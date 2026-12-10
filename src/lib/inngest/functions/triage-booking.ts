import { getAnalyzer } from "@/lib/analyzer";
import { getCalApi } from "@/lib/cal/api";
import * as repo from "@/lib/db/repo";
import { getGateway } from "@/lib/email";
import { inngest } from "@/lib/inngest/client";
import { bookingRequested } from "@/lib/inngest/events";
import { log } from "@/lib/log";
import { triageBooking as runTriage, type StepRunner } from "@/lib/triage/triage";

/**
 * Tri d'une réservation en attente (cal/booking.requested). Une seule
 * exécution à la fois par réservation.
 */
export const triageBooking = inngest.createFunction(
  {
    id: "triage-booking",
    name: "Tri d'une réservation",
    triggers: [bookingRequested],
    concurrency: { key: "event.data.calUid", limit: 1 },
    retries: 4,
    onFailure: async ({ event, error }) => {
      const webhookEventId = event.data.event.data.webhookEventId;
      log.error("triage.failed", { webhookEventId, err: error });
      await repo.markWebhookEvent(webhookEventId, { status: "failed", error: error.message, processed: true });
    },
  },
  async ({ event, step }) => {
    // Les valeurs renvoyées par les étapes du tri sont déjà sérialisables
    // (chaînes, nombres, booléens, null) : Jsonify<T> et T coïncident.
    const runner: StepRunner = {
      run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as unknown as Promise<T>,
    };
    return runTriage(
      { webhookEventId: event.data.webhookEventId },
      { repo, analyzer: getAnalyzer(), cal: getCalApi(), gateway: getGateway() },
      runner,
    );
  },
);
