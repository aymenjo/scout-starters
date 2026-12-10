import { getCalApi } from "@/lib/cal/api";
import * as repo from "@/lib/db/repo";
import { getGateway } from "@/lib/email";
import { reviewTimings } from "@/lib/env";
import { inngest } from "@/lib/inngest/client";
import { inquiryChanged } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";
import { reconcileInquiry as runReconcile } from "@/lib/reconcile/reconcile";
import { sendAlert } from "@/lib/telegram/alerts";
import { getTelegramApi } from "@/lib/telegram/api";

/**
 * Réconciliation d'une demande (scout/inquiry.changed) : la seule fonction
 * qui agit vers l'extérieur. Une exécution à la fois par demande ; les
 * événements suivants attendent leur tour et relisent l'état.
 */
export const reconcileInquiry = inngest.createFunction(
  {
    id: "reconcile-inquiry",
    name: "Réconciliation d'une demande",
    triggers: [inquiryChanged],
    concurrency: { key: "event.data.inquiryId", limit: 1 },
    retries: 4,
    onFailure: async ({ event, error, step }) => {
      const { inquiryId } = event.data.event.data;
      log.error("reconcile.failed", { inquiryId, err: error });
      await step.run("alert", () =>
        sendAlert(
          { repo, telegram: getTelegramApi() },
          {
            title: "Action en échec sur une demande",
            details: [`Demande ${inquiryId}`, `Erreur : ${error.message.slice(0, 300)}`],
            inquiryId,
          },
        ),
      );
    },
  },
  async ({ event, step }) =>
    runReconcile(
      { inquiryId: event.data.inquiryId },
      { repo, cal: getCalApi(), gateway: getGateway(), telegram: getTelegramApi(), timings: reviewTimings() },
      toStepRunner(step),
    ),
);
