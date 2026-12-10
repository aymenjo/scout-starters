import { applyBookingChange } from "@/lib/booking/changes";
import * as repo from "@/lib/db/repo";
import { getEnv } from "@/lib/env";
import { inngest } from "@/lib/inngest/client";
import { bookingCancelled, bookingRescheduled } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";

/**
 * Annulation ou décalage reçu de Cal.com. Une exécution à la fois par
 * réservation ; une réservation encore inconnue est réessayée (le webhook
 * peut précéder celui de la réservation).
 */
export const bookingChanged = inngest.createFunction(
  {
    id: "booking-changed",
    name: "Annulation ou décalage d'une réservation",
    triggers: [bookingCancelled, bookingRescheduled],
    concurrency: { key: "event.data.calUid", limit: 1 },
    retries: 6,
    onFailure: async ({ event, error, step }) => {
      const { webhookEventId } = event.data.event.data;
      log.error("booking_change.failed", { webhookEventId, err: error });
      await step.run("mark-failed", () =>
        repo.markWebhookEvent(webhookEventId, { status: "failed", error: error.message, processed: true }),
      );
    },
  },
  async ({ event, step }) =>
    applyBookingChange(
      { webhookEventId: event.data.webhookEventId },
      { repo, directEventTypeId: getEnv().CAL_DIRECT_EVENT_TYPE_ID ?? null },
      toStepRunner(step),
    ),
);
