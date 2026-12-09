import { NonRetriableError } from "inngest";
import type { AnalysisInput, Analyzer } from "@/lib/analyzer";
import { CalPayloadError, parseBookingRequested, toIngestInput } from "@/lib/cal/payload";
import type * as repo from "@/lib/db/repo";
import type { IngestMode } from "@/lib/db/repo";
import type { Json } from "@/lib/db/database.types";
import { decide, type Analysis, type Decision } from "@/lib/domain/decision";
import type { InquiryStatus } from "@/lib/domain/types";
import { inquiryChanged, toOutgoing } from "@/lib/inngest/events";
import type { StepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";

/**
 * Tri d'une réservation en attente : ingestion → analyse → décision
 * enregistrée → `scout/inquiry.changed`. Les effets (Cal.com, emails,
 * Telegram, rappels) sont l'affaire du réconciliateur.
 *
 * - Nouvelle demande (ou nouvel essai d'une demande pas encore décidée) :
 *   analyse, puis décision, sauf si la demande a été remplacée entre-temps.
 * - Décalage à confirmer : même demande, aucune nouvelle analyse ; le
 *   réconciliateur reconfirme la nouvelle réservation.
 * - La demande remplacée, s'il y en a une, est aussi signalée : sa
 *   réservation est à annuler dans Cal.com.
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
}

export interface TriageOutcome {
  inquiryId: string;
  mode: IngestMode;
  /** Décision enregistrée par ce tri ; null si la demande n'était pas à analyser ou a été décidée ailleurs. */
  decision: Decision["status"] | null;
  /** Statut de la demande à l'ingestion. */
  inquiryStatus: InquiryStatus;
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
    return repo.ingestBookingRequest(toIngestInput(request, event.receivedAt));
  });
  const { inquiryId } = ingest;

  // Un décalage garde la décision de sa demande : jamais de nouvelle analyse.
  let decision: Decision["status"] | null = null;
  if (ingest.mode !== "rescheduled" && ingest.inquiryStatus === "pending") {
    const subject = await step.run("load", () => repo.getInquiryForAnalysis(inquiryId));
    if (subject.status === "pending") {
      const analysisInput: AnalysisInput = {
        answers: subject.answers,
        company: subject.company,
        role: subject.role,
        website: subject.website,
      };
      const analysis: Analysis = await step.run("analyze", () => deps.analyzer.analyze(analysisInput));
      decision = await step.run("decide", async () => {
        const proposed = decide(analysis);
        const audit = { ...analysis, analyzer: deps.analyzer.name, analyzedAt: new Date().toISOString() };
        // false : décidée ou remplacée entre-temps, la base fait foi.
        return (await repo.recordDecision(inquiryId, proposed, audit as unknown as Json)) ? proposed.status : null;
      });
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
