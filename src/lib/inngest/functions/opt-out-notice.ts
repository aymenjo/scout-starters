import * as repo from "@/lib/db/repo";
import { inngest } from "@/lib/inngest/client";
import { prospectOptedOut } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { announceOptOut } from "@/lib/optout/notice";
import { getTelegramApi } from "@/lib/telegram/api";

/** Désinscription avec rendez-vous prévu : consultant prévenu, rendez-vous maintenu. */
export const optOutNotice = inngest.createFunction(
  {
    id: "opt-out-notice",
    name: "Annonce d'une désinscription",
    triggers: [prospectOptedOut],
    concurrency: { key: "event.data.prospectId", limit: 1 },
    retries: 4,
  },
  async ({ event, step }) =>
    announceOptOut({ prospectId: event.data.prospectId }, { repo, telegram: getTelegramApi() }, toStepRunner(step)),
);
