import { NonRetriableError } from "inngest";
import type { AnalysisInput, Analyzer } from "@/lib/analyzer";
import { CalApiError, type CalApi } from "@/lib/cal/api";
import { CalPayloadError, parseBookingRequested, toIngestInput } from "@/lib/cal/payload";
import type * as repo from "@/lib/db/repo";
import type { TriageState } from "@/lib/db/repo";
import type { Json } from "@/lib/db/database.types";
import { decide, type Analysis, type Decision } from "@/lib/domain/decision";
import type { Gateway, SendResult } from "@/lib/email/gateway";
import { verdictKey } from "@/lib/email/keys";
import { bookingConfirmedAttachments, bookingConfirmedEmail } from "@/lib/email/templates/booking-confirmed";
import { bookingDeclinedEmail } from "@/lib/email/templates/booking-declined";
import { log } from "@/lib/log";

/**
 * Tri d'une réservation en attente : ingestion → analyse → décision →
 * Cal.com → email de verdict.
 *
 * Chaque effet est une étape durable (mémorisée par Inngest) et chaque étape
 * vérifie l'état en base avant d'agir : un nouvel essai ou un rejeu reprend
 * là où le tri s'était arrêté, sans nouvelle analyse, sans second appel à
 * Cal.com et sans second email (clé d'idempotence du verdict).
 *
 * Toutes les lectures de la base passent par des étapes : le déroulé reste
 * déterministe d'une exécution à l'autre.
 */

export interface StepRunner {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>;
}

export type TriageRepo = Pick<
  typeof repo,
  | "getWebhookEvent"
  | "markWebhookEvent"
  | "ingestBookingRequest"
  | "getTriageState"
  | "recordDecision"
  | "markBookingStatus"
  | "markVerdictSent"
>;

export interface TriageDeps {
  repo: TriageRepo;
  analyzer: Analyzer;
  cal: CalApi;
  gateway: Pick<Gateway, "send">;
}

export type TriageOutcome =
  | { status: "skipped"; reason: "verdict_already_sent" | "not_triageable" | "booking_closed"; inquiryId: string }
  | {
      status: "done";
      inquiryId: string;
      decision: Decision["status"];
      decidedBy: Decision["decidedBy"];
      email: SendResult["status"];
    };

/** Motif transmis à Cal.com lors d'un refus : neutre, le motif interne reste chez Scout. */
export const CAL_DECLINE_REASON = "Demande non retenue après analyse.";

function decisionFromState(state: TriageState): Decision | null {
  const { inquiry } = state;
  if (inquiry.status !== "qualified" && inquiry.status !== "not_qualified") return null;
  return {
    status: inquiry.status,
    decidedBy: inquiry.decidedBy ?? "scout",
    reasonCode: inquiry.reasonCode,
    reason: inquiry.reason ?? "",
    summary: inquiry.summary,
    alternative: inquiry.alternative,
  };
}

function calStep<T>(action: () => Promise<T>): Promise<T> {
  return action().catch((error: unknown) => {
    if (error instanceof CalApiError && !error.retryable) {
      throw new NonRetriableError(error.message, { cause: error });
    }
    throw error;
  });
}

function sendVerdict(gateway: TriageDeps["gateway"], state: TriageState, decision: Decision): Promise<SendResult> {
  const { inquiry, booking } = state;
  const startAt = new Date(booking.startAt);
  const base = { idempotencyKey: verdictKey(inquiry.id), prospectId: inquiry.prospectId, inquiryId: inquiry.id };

  if (decision.status === "qualified") {
    const input = {
      startAt,
      endAt: new Date(booking.endAt),
      meetingUrl: booking.meetingUrl,
      icalUid: booking.icalUid ?? booking.calUid,
    };
    return gateway.send({
      ...base,
      kind: "booking_confirmed",
      render: (ctx) => bookingConfirmedEmail(input, ctx),
      attachments: (ctx) => bookingConfirmedAttachments(input, ctx),
    });
  }

  const alternative = decision.alternative ?? "free_resources";
  return gateway.send({
    ...base,
    kind: "booking_declined",
    render: (ctx) => bookingDeclinedEmail({ alternative, startAt }, ctx),
  });
}

export async function triageBooking(
  input: { webhookEventId: string },
  deps: TriageDeps,
  step: StepRunner,
): Promise<TriageOutcome> {
  const { repo } = deps;

  const { ingest, state } = await step.run("ingest", async () => {
    const event = await repo.getWebhookEvent(input.webhookEventId);
    let request;
    try {
      request = parseBookingRequested(event.payload);
    } catch (error) {
      if (error instanceof CalPayloadError) throw new NonRetriableError(error.message, { cause: error });
      throw error;
    }
    const ingest = await repo.ingestBookingRequest(toIngestInput(request, event.receivedAt));
    return { ingest, state: await repo.getTriageState(ingest.inquiryId, ingest.bookingId) };
  });
  const inquiryId = ingest.inquiryId;

  const finish = async (outcome: TriageOutcome): Promise<TriageOutcome> => {
    await step.run("finish", () => repo.markWebhookEvent(input.webhookEventId, { status: "dispatched", processed: true }));
    log.info("triage.finished", { webhookEventId: input.webhookEventId, ...outcome });
    return outcome;
  };

  if (state.inquiry.verdictSentAt) return finish({ status: "skipped", reason: "verdict_already_sent", inquiryId });

  // 1. Décision : celle déjà enregistrée, sinon analyse puis règles.
  let decision = decisionFromState(state);
  if (!decision) {
    if (state.inquiry.status !== "pending") return finish({ status: "skipped", reason: "not_triageable", inquiryId });

    const analysisInput: AnalysisInput = {
      answers: state.inquiry.answers,
      company: state.prospect.company,
      role: state.prospect.role,
      website: state.prospect.website,
    };
    const analysis: Analysis = await step.run("analyze", () => deps.analyzer.analyze(analysisInput));

    decision = await step.run("decide", async () => {
      const proposed = decide(analysis);
      const audit = { ...analysis, analyzer: deps.analyzer.name, analyzedAt: new Date().toISOString() };
      if (await repo.recordDecision(inquiryId, proposed, audit as unknown as Json)) return proposed;
      // Décidée entre-temps : la décision existante prévaut.
      const current = await repo.getTriageState(inquiryId, ingest.bookingId);
      const existing = decisionFromState(current);
      if (!existing) throw new Error(`Demande ${inquiryId} : décision introuvable après conflit`);
      return existing;
    });
  }

  // 2. Cal.com : confirmer ou refuser la réservation encore en attente.
  const { booking } = state;
  if (booking.status === "pending") {
    if (decision.status === "qualified") {
      await step.run("cal-confirm", async () => {
        const { meetingUrl } = await calStep(() => deps.cal.confirmBooking(booking.calUid));
        await repo.markBookingStatus(booking.id, "accepted", { meetingUrl });
      });
    } else {
      await step.run("cal-decline", async () => {
        await calStep(() => deps.cal.declineBooking(booking.calUid, CAL_DECLINE_REASON));
        await repo.markBookingStatus(booking.id, "rejected");
      });
    }
  } else if (booking.status === "cancelled") {
    return finish({ status: "skipped", reason: "booking_closed", inquiryId });
  }

  // 3. Email de verdict, via la passerelle (consentement, désinscription, idempotence).
  const finalDecision = decision;
  const email = await step.run("send-verdict", async () => {
    const fresh = await repo.getTriageState(inquiryId, ingest.bookingId);
    const result = await sendVerdict(deps.gateway, fresh, finalDecision);
    if (result.status !== "refused") await repo.markVerdictSent(inquiryId);
    return result.status;
  });

  return finish({ status: "done", inquiryId, decision: decision.status, decidedBy: decision.decidedBy, email });
}
