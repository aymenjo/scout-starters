import { getAnalyzer } from "@/lib/analyzer";
import * as repo from "@/lib/db/repo";
import { getEnv } from "@/lib/env";
import { inngest } from "@/lib/inngest/client";
import { bookingRequested } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";
import { sendAlert } from "@/lib/telegram/alerts";
import { getTelegramApi } from "@/lib/telegram/api";
import { triageBooking as runTriage } from "@/lib/triage/triage";

/**
 * Tri d'une réservation en attente (cal/booking.requested), y compris une
 * réservation par l'event caché « Rendez-vous direct ». Une seule
 * exécution à la fois par réservation. En cas d'échec définitif, le
 * consultant est alerté sur Telegram : la réservation reste en attente dans
 * Cal.com, à traiter à la main.
 */
export const triageBooking = inngest.createFunction(
  {
    id: "triage-booking",
    name: "Tri d'une réservation",
    triggers: [bookingRequested],
    concurrency: { key: "event.data.calUid", limit: 1 },
    retries: 4,
    onFailure: async ({ event, error, step }) => {
      const { webhookEventId, calUid } = event.data.event.data;
      log.error("triage.failed", { webhookEventId, calUid, err: error });
      await step.run("mark-failed", () =>
        repo.markWebhookEvent(webhookEventId, { status: "failed", error: error.message, processed: true }),
      );
      await step.run("alert", async () => {
        const booking = await repo.findBookingByCalUid(calUid);
        await sendAlert(
          { repo, telegram: getTelegramApi() },
          {
            title: "Tri en échec",
            details: [`Réservation Cal.com ${calUid}`, `Erreur : ${error.message.slice(0, 300)}`],
            inquiryId: booking?.inquiryId ?? null,
            bookingId: booking?.id ?? null,
          },
        );
      });
    },
  },
  async ({ event, step }) =>
    runTriage(
      { webhookEventId: event.data.webhookEventId },
      { repo, analyzer: getAnalyzer(), directEventTypeId: getEnv().CAL_DIRECT_EVENT_TYPE_ID ?? null },
      toStepRunner(step),
    ),
);
