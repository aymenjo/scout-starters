import { NonRetriableError } from "inngest";
import { consultant as defaultConsultant, type ConsultantConfig } from "@/config/consultant";
import { parisWeekBounds } from "@/lib/dates";
import type * as repo from "@/lib/db/repo";
import { DAY_MS } from "@/lib/domain/schedule";
import type { Gateway, SendResult } from "@/lib/email/gateway";
import { recapManualKey, recapWeekKey } from "@/lib/email/keys";
import { weeklyRecapEmail } from "@/lib/email/templates/weekly-recap";
import type { StepRunner } from "@/lib/inngest/steps";
import { computeRecap, type Recap } from "./stats";

/**
 * Récap envoyé au consultant :
 * - chaque lundi à 8 h (Paris), sur la semaine écoulée, clé `recap:week:<lundi>` ;
 * - à la main (scout/recap.requested), sur [from, to) ou les 7 derniers
 *   jours, clé `recap:manual:<requestId>` : chaque demande donne son récap,
 *   la même demande rejouée n'en donne qu'un.
 * Il part même si la semaine est vide. Calculé dans une étape, envoyé dans
 * la suivante : un nouvel essai renvoie exactement le même contenu.
 */

export type RecapTrigger =
  | { kind: "weekly"; firedAt: string }
  | { kind: "manual"; requestId: string; from?: string; to?: string };

export interface RecapDeps {
  repo: Pick<typeof repo, "getRecapData">;
  gateway: Pick<Gateway, "send">;
  consultant?: ConsultantConfig;
  now?: () => Date;
}

export interface RecapOutcome {
  status: SendResult["status"];
  key: string;
  from: string;
  to: string;
  listed: number;
}

/** Fenêtre et clé d'un déclenchement. */
export function recapWindow(trigger: RecapTrigger, now: Date): { from: Date; to: Date; key: string } {
  if (trigger.kind === "weekly") {
    const { from, to, weekStart } = parisWeekBounds(new Date(trigger.firedAt));
    return { from, to, key: recapWeekKey(weekStart) };
  }
  const to = trigger.to ? new Date(trigger.to) : now;
  const from = trigger.from ? new Date(trigger.from) : new Date(to.getTime() - 7 * DAY_MS);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
    throw new NonRetriableError(`Fenêtre du récap invalide : ${trigger.from ?? "?"} → ${trigger.to ?? "?"}`);
  }
  return { from, to, key: recapManualKey(trigger.requestId) };
}

export async function runWeeklyRecap(trigger: RecapTrigger, deps: RecapDeps, step: StepRunner): Promise<RecapOutcome> {
  const now = deps.now ?? (() => new Date());
  const consultant = deps.consultant ?? defaultConsultant;

  const computed = await step.run("compute", async () => {
    const window = recapWindow(trigger, now());
    const data = await deps.repo.getRecapData({ from: window.from.toISOString(), to: window.to.toISOString() });
    return { key: window.key, recap: computeRecap(data, window, consultant) };
  });
  const recap: Recap = computed.recap;

  const status = await step.run("send", async () => {
    const result = await deps.gateway.send({
      recipient: "consultant",
      kind: "weekly_recap",
      idempotencyKey: computed.key,
      render: (ctx) => weeklyRecapEmail(recap, ctx),
    });
    return result.status;
  });
  return { status, key: computed.key, from: recap.from, to: recap.to, listed: recap.list.length };
}
