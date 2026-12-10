import { NonRetriableError } from "inngest";
import { SCREENING_RULES_VERSION } from "@/config/screening";
import { parseFormSubmitted } from "@/lib/cal/form";
import { CalPayloadError } from "@/lib/cal/payload";
import type * as repo from "@/lib/db/repo";
import type { ScreeningMode } from "@/lib/db/repo";
import type { Json } from "@/lib/db/database.types";
import { ruleDecision } from "@/lib/domain/decision";
import { screen, unknownOptions } from "@/lib/domain/screening";
import type { ScreeningReason } from "@/config/screening";
import { inquiryChanged, toOutgoing } from "@/lib/inngest/events";
import type { StepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";

/**
 * Soumission du formulaire de routage (cal/form.submitted).
 *
 * Cal.com a déjà orienté le prospect : vers l'agenda, ou vers l'écran d'un
 * cas évident. Scout applique la même règle (src/config/screening.ts) :
 * - cas évident : demande `screened_out` inactive et sans réservation
 *   (record_screening), puis `scout/inquiry.changed` ; le réconciliateur
 *   envoie l'email bienveillant. Une nouvelle soumission évidente du même
 *   prospect dans les 24 h réutilise l'écarté : aucun nouvel email ;
 * - sinon, ou sans email : rien n'est enregistré, la réservation qui suivra
 *   sera triée.
 */

export type ScreenFormRepo = Pick<typeof repo, "getWebhookEvent" | "markWebhookEvent" | "recordScreening">;

export type ScreenFormOutcome =
  | { status: "not_evident" | "no_email" }
  | { status: "screened"; inquiryId: string; mode: ScreeningMode; reasonCode: ScreeningReason };

export async function screenForm(
  input: { webhookEventId: string },
  deps: { repo: ScreenFormRepo },
  step: StepRunner,
): Promise<ScreenFormOutcome> {
  const { repo } = deps;

  const outcome = await step.run("screen", async (): Promise<ScreenFormOutcome> => {
    const event = await repo.getWebhookEvent(input.webhookEventId);
    let submission;
    try {
      submission = parseFormSubmitted(event.payload);
    } catch (error) {
      if (error instanceof CalPayloadError) throw new NonRetriableError(error.message, { cause: error });
      throw error;
    }
    for (const option of unknownOptions(submission.answers)) {
      log.warn("screening.unknown_option", { webhookEventId: input.webhookEventId, ...option });
    }

    const match = screen(submission.answers);
    if (!match) return { status: "not_evident" };
    if (!submission.email) return { status: "no_email" };

    const decision = ruleDecision(match);
    const result = await repo.recordScreening({
      webhook_event_id: input.webhookEventId,
      email: submission.email,
      name: submission.name,
      company: submission.company,
      website: submission.website,
      role: submission.role,
      answers: submission.answers,
      consent_at: submission.consent ? (submission.createdAt ?? event.receivedAt) : null,
      received_at: event.receivedAt,
      reason_code: match.reasonCode,
      reason: decision.reason,
      alternative: decision.alternative ?? "free_resources",
      analysis: {
        analyzer: "rules",
        rulesVersion: SCREENING_RULES_VERSION,
        matched: match.matched,
        analyzedAt: new Date().toISOString(),
      } as unknown as Json,
    });
    return { status: "screened", inquiryId: result.inquiryId, mode: result.mode, reasonCode: match.reasonCode };
  });

  if (outcome.status === "screened") {
    await step.sendEvent("inquiry-changed", toOutgoing(inquiryChanged.create({ inquiryId: outcome.inquiryId })));
  }
  await step.run("finish", () => repo.markWebhookEvent(input.webhookEventId, { status: "dispatched", processed: true }));

  log.info("screening.finished", { webhookEventId: input.webhookEventId, ...outcome });
  return outcome;
}
