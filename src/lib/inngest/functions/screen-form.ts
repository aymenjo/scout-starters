import * as repo from "@/lib/db/repo";
import { inngest } from "@/lib/inngest/client";
import { formSubmitted } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";
import { screenForm as runScreenForm } from "@/lib/screening/form";
import { sendAlert } from "@/lib/telegram/alerts";
import { getTelegramApi } from "@/lib/telegram/api";

/**
 * Soumission du formulaire de routage (cal/form.submitted) : écarte les cas
 * évidents. En cas d'échec définitif, le consultant est alerté : le
 * prospect a vu l'écran de Cal.com mais n'a pas reçu l'email.
 */
export const screenForm = inngest.createFunction(
  {
    id: "screen-form",
    name: "Formulaire de routage",
    triggers: [formSubmitted],
    retries: 4,
    onFailure: async ({ event, error, step }) => {
      const { webhookEventId } = event.data.event.data;
      log.error("screening.failed", { webhookEventId, err: error });
      await step.run("mark-failed", () =>
        repo.markWebhookEvent(webhookEventId, { status: "failed", error: error.message, processed: true }),
      );
      await step.run("alert", () =>
        sendAlert(
          { repo, telegram: getTelegramApi() },
          {
            title: "Formulaire de routage en échec",
            details: [`Soumission ${webhookEventId}`, `Erreur : ${error.message.slice(0, 300)}`],
          },
        ),
      );
    },
  },
  async ({ event, step }) => runScreenForm({ webhookEventId: event.data.webhookEventId }, { repo }, toStepRunner(step)),
);
