import { NonRetriableError } from "inngest";
import { SCREENING_RULES_VERSION } from "@/config/screening";
import type { AnalysisInput, Analyzer } from "@/lib/analyzer";
import { CalPayloadError, parseBookingRequested, sourceOf, toIngestInput } from "@/lib/cal/payload";
import type * as repo from "@/lib/db/repo";
import type { IngestMode, InquiryForAnalysis } from "@/lib/db/repo";
import type { Json } from "@/lib/db/database.types";
import { decide, directDecision, ruleDecision, withNoShowHistory, type Analysis, type Decision } from "@/lib/domain/decision";
import { screen, unknownOptions } from "@/lib/domain/screening";
import type { InquiryStatus } from "@/lib/domain/types";
import { inquiryChanged, toOutgoing } from "@/lib/inngest/events";
import type { StepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";

/**
 * Tri d'une réservation en attente : ingestion → décision enregistrée →
 * `scout/inquiry.changed`. Les effets (Cal.com, emails, Telegram, rappels,
 * fiche) sont l'affaire du réconciliateur.
 *
 * Une nouvelle demande (ou le nouvel essai d'une demande pas encore
 * décidée) suit l'une des trois voies, sauf si elle a été remplacée
 * entre-temps :
 * 1. rendez-vous direct (lien « Repêcher ») : confirmé sans analyse, sans
 *    règle et sans la règle d'absence ;
 * 2. cas évident (src/config/screening.ts) : refusé par la règle, sans appel
 *    à Claude ;
 * 3. sinon : analyse par Claude, décision, puis règle d'absence (un prospect
 *    déjà absent passe en doute).
 *
 * Un décalage à confirmer garde la décision de sa demande : aucune nouvelle
 * analyse, le réconciliateur reconfirme. La demande remplacée, s'il y en a
 * une, est aussi signalée : sa réservation est à annuler dans Cal.com.
 *
 * Toutes les lectures de la base passent par des étapes : le déroulé reste
 * déterministe d'une exécution à l'autre.
 */

export type TriageRepo = Pick<
  typeof repo,
  "getWebhookEvent" | "markWebhookEvent" | "ingestBookingRequest" | "getInquiryForAnalysis" | "recordDecision"
>;

export interface TriageDeps {
  repo: TriageRepo;
  analyzer: Analyzer;
  /** Event caché « Rendez-vous direct » (CAL_DIRECT_EVENT_TYPE_ID). */
  directEventTypeId?: string | null;
}

export interface TriageOutcome {
  inquiryId: string;
  mode: IngestMode;
  /** Décision enregistrée par ce tri ; null si la demande n'était pas à analyser ou a été décidée ailleurs. */
  decision: Decision["status"] | null;
  /** Statut de la demande à l'ingestion. */
  inquiryStatus: InquiryStatus;
}

/** Dernière présence renseignée « Absent » : début du rendez-vous manqué. */
function lastAbsence(subject: InquiryForAnalysis): Date | null {
  return subject.lastAttendance?.attendance === "absent" ? new Date(subject.lastAttendance.startAt) : null;
}

export async function triageBooking(
  input: { webhookEventId: string },
  deps: TriageDeps,
  step: StepRunner,
): Promise<TriageOutcome> {
  const { repo } = deps;

  const ingest = await step.run("ingest", async () => {
    const event = await repo.getWebhookEvent(input.webhookEventId);
    let request;
    try {
      request = parseBookingRequested(event.payload);
    } catch (error) {
      if (error instanceof CalPayloadError) throw new NonRetriableError(error.message, { cause: error });
      throw error;
    }
    return repo.ingestBookingRequest(toIngestInput(request, event.receivedAt, sourceOf(request, deps.directEventTypeId)));
  });
  const { inquiryId } = ingest;

  /** Enregistre la décision ; false : décidée ou remplacée entre-temps, la base fait foi. */
  const record = (proposed: Decision, audit: Record<string, unknown>) =>
    step.run("decide", async () => {
      const analysis = { ...audit, analyzedAt: new Date().toISOString() };
      return (await repo.recordDecision(inquiryId, proposed, analysis as unknown as Json)) ? proposed.status : null;
    });

  let decision: Decision["status"] | null = null;
  if (ingest.mode !== "rescheduled" && ingest.inquiryStatus === "pending") {
    const subject = await step.run("load", async () => {
      const loaded = await repo.getInquiryForAnalysis(inquiryId);
      const unknown = loaded.source === "direct_link" ? [] : unknownOptions(loaded.answers);
      for (const option of unknown) log.warn("screening.unknown_option", { inquiryId, ...option });
      return loaded;
    });

    if (subject.status === "pending") {
      const match = subject.source === "direct_link" ? null : screen(subject.answers);
      if (subject.source === "direct_link") {
        decision = await record(directDecision(), { analyzer: "direct_link" });
      } else if (match) {
        decision = await record(ruleDecision(match), {
          analyzer: "rules",
          rulesVersion: SCREENING_RULES_VERSION,
          matched: match.matched,
        });
      } else {
        const analysisInput: AnalysisInput = {
          answers: subject.answers,
          company: subject.company,
          role: subject.role,
          website: subject.website,
        };
        const analysis: Analysis = await step.run("analyze", () => deps.analyzer.analyze(analysisInput));
        const absentAt = lastAbsence(subject);
        decision = await record(withNoShowHistory(decide(analysis), absentAt), {
          ...analysis,
          analyzer: deps.analyzer.name,
          ...(absentAt ? { lastAbsentAt: absentAt.toISOString() } : {}),
        });
      }
    }
  }

  const changed = [inquiryId, ...(ingest.replacedInquiryId ? [ingest.replacedInquiryId] : [])];
  await step.sendEvent(
    "inquiry-changed",
    changed.map((id) => toOutgoing(inquiryChanged.create({ inquiryId: id }))),
  );
  await step.run("finish", () => repo.markWebhookEvent(input.webhookEventId, { status: "dispatched", processed: true }));

  const outcome: TriageOutcome = { inquiryId, mode: ingest.mode, decision, inquiryStatus: ingest.inquiryStatus };
  log.info("triage.finished", { webhookEventId: input.webhookEventId, ...outcome });
  return outcome;
}
