import { NonRetriableError } from "inngest";
import { CalPayloadError, parseBookingCancelled, parseBookingRescheduled, sourceOf, toIngestInput } from "@/lib/cal/payload";
import type * as repo from "@/lib/db/repo";
import { inquiryChanged, toOutgoing } from "@/lib/inngest/events";
import type { StepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";

/**
 * Annulation ou décalage reçu de Cal.com (cal/booking.cancelled,
 * cal/booking.rescheduled) : le fait est enregistré, puis la demande est
 * signalée au réconciliateur, qui arrête minuteurs et rappels, et
 * replanifie après un décalage.
 *
 * - Annulation : fermeture idempotente. L'écho d'une annulation faite par
 *   Scout (réservation remplacée) garde son intention et ne change rien.
 * - Décalage confirmé d'office : nouvelle réservation sur la même demande,
 *   l'ancienne est fermée.
 *
 * Les webhooks peuvent arriver dans n'importe quel ordre : une réservation
 * encore inconnue lève une erreur réessayable, le temps que sa demande soit
 * ingérée par le tri.
 */

export type BookingChangeRepo = Pick<
  typeof repo,
  "getWebhookEvent" | "markWebhookEvent" | "closeBooking" | "findBookingByCalUid" | "ingestBookingRequest"
>;

export class UnknownBookingError extends Error {
  constructor(calUid: string) {
    super(`Réservation Cal.com ${calUid} encore inconnue de Scout`);
    this.name = "UnknownBookingError";
  }
}

export type BookingChangeOutcome =
  | { change: "cancelled"; inquiryId: string; newlyClosed: boolean }
  | { change: "rescheduled"; inquiryId: string; mode: repo.IngestMode };

function payloadError(error: unknown): never {
  if (error instanceof CalPayloadError) throw new NonRetriableError(error.message, { cause: error });
  throw error;
}

export interface BookingChangeDeps {
  repo: BookingChangeRepo;
  /** Event caché « Rendez-vous direct » : origine d'un décalage traité comme une nouvelle demande. */
  directEventTypeId?: string | null;
}

export async function applyBookingChange(
  input: { webhookEventId: string },
  deps: BookingChangeDeps,
  step: StepRunner,
): Promise<BookingChangeOutcome> {
  const { repo } = deps;

  const outcome = await step.run("apply", async (): Promise<BookingChangeOutcome> => {
    const event = await repo.getWebhookEvent(input.webhookEventId);

    if (event.triggerEvent === "BOOKING_CANCELLED") {
      let uid: string;
      try {
        ({ uid } = parseBookingCancelled(event.payload));
      } catch (error) {
        payloadError(error);
      }
      const closed = await repo.closeBooking(uid, "cancelled", "cancelled");
      if (!closed) throw new UnknownBookingError(uid);
      return { change: "cancelled", inquiryId: closed.inquiryId, newlyClosed: closed.newlyClosed };
    }

    if (event.triggerEvent === "BOOKING_RESCHEDULED") {
      let request;
      try {
        request = parseBookingRescheduled(event.payload);
      } catch (error) {
        payloadError(error);
      }
      const [origin, known] = await Promise.all([
        repo.findBookingByCalUid(request.rescheduleUid as string),
        repo.findBookingByCalUid(request.uid),
      ]);
      if (!origin && !known) throw new UnknownBookingError(request.rescheduleUid as string);
      const ingest = await repo.ingestBookingRequest(
        toIngestInput(request, event.receivedAt, sourceOf(request, deps.directEventTypeId)),
      );
      if (ingest.mode === "created") {
        log.warn("booking_change.reschedule_as_new", { webhookEventId: input.webhookEventId, inquiryId: ingest.inquiryId });
      }
      return { change: "rescheduled", inquiryId: ingest.inquiryId, mode: ingest.mode };
    }

    throw new NonRetriableError(`Déclencheur inattendu : ${event.triggerEvent ?? "absent"}`);
  });

  await step.sendEvent("inquiry-changed", toOutgoing(inquiryChanged.create({ inquiryId: outcome.inquiryId })));
  await step.run("finish", () => repo.markWebhookEvent(input.webhookEventId, { status: "dispatched", processed: true }));
  log.info("booking_change.applied", { webhookEventId: input.webhookEventId, ...outcome });
  return outcome;
}
