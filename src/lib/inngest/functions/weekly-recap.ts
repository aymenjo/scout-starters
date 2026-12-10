import { cron } from "inngest";
import * as repo from "@/lib/db/repo";
import { getGateway } from "@/lib/email";
import { inngest } from "@/lib/inngest/client";
import { recapRequested } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";
import { runWeeklyRecap, type RecapTrigger } from "@/lib/recap/recap";
import { sendAlert } from "@/lib/telegram/alerts";
import { getTelegramApi } from "@/lib/telegram/api";

/** Lundi 8 h, heure de Paris. */
export const WEEKLY_RECAP_CRON = "TZ=Europe/Paris 0 8 * * 1";

/** Récap au consultant : chaque lundi sur la semaine écoulée, ou à la main. */
export const weeklyRecap = inngest.createFunction(
  {
    id: "weekly-recap",
    name: "Récap de la semaine",
    triggers: [cron(WEEKLY_RECAP_CRON), recapRequested],
    retries: 4,
    onFailure: async ({ error, step }) => {
      log.error("recap.failed", { err: error });
      await step.run("alert", () =>
        sendAlert(
          { repo, telegram: getTelegramApi() },
          { title: "Récap en échec", details: [`Erreur : ${error.message.slice(0, 300)}`] },
        ),
      );
    },
  },
  async ({ event, step }) => {
    const trigger: RecapTrigger =
      event.name === "scout/recap.requested"
        ? { kind: "manual", requestId: event.data.requestId, from: event.data.from, to: event.data.to }
        : { kind: "weekly", firedAt: new Date(event.ts ?? Date.now()).toISOString() };
    return runWeeklyRecap(trigger, { repo, gateway: getGateway() }, toStepRunner(step));
  },
);
