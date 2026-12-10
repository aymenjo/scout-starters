import type * as repo from "@/lib/db/repo";
import type { ResolveOutcome } from "@/lib/db/repo";
import type { Gateway } from "@/lib/email/gateway";
import { reviewPendingKey } from "@/lib/email/keys";
import { reviewPendingEmail } from "@/lib/email/templates/review-pending";
import { inquiryChanged, toOutgoing } from "@/lib/inngest/events";
import type { StepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";
import type { TelegramApi } from "@/lib/telegram/api";
import { relaunchResolvedMessage, reviewPromptMessage, reviewRelaunchMessage } from "@/lib/telegram/messages";

/**
 * Minuteur d'un doute (scout/review.requested), dans l'ordre :
 * 1. email d'attente au prospect, avec l'heure limite (avant Telegram, pour
 *    qu'un clic rapide ne fasse pas arriver « en attente » après la
 *    confirmation) ;
 * 2. notification Telegram au consultant, avec les boutons ;
 * 3. relance à + 4 h, en réponse au message d'origine, si c'est avant
 *    l'échéance ;
 * 4. à l'échéance, confirmation par défaut (resolve_review).
 *
 * Chaque étape relit l'avis et s'arrête s'il est déjà résolu. Une réponse
 * du consultant ou une fermeture de la réservation annule le minuteur
 * (cancelOn) ; la décision elle-même passe par le réconciliateur.
 */

export type ReviewTimerRepo = Pick<typeof repo, "getReviewPrompt" | "setPromptMessage" | "resolveReview">;

export interface ReviewTimerDeps {
  repo: ReviewTimerRepo;
  gateway: Pick<Gateway, "send">;
  telegram: Pick<TelegramApi, "sendMessage" | "editMessageText">;
}

export interface ReviewTimerInput {
  inquiryId: string;
  bookingId: string;
  promptId: string;
}

export type ReviewTimerOutcome =
  | { status: "resolved_before_notice" }
  | { status: "defaulted" | Exclude<ResolveOutcome, "resolved"> };

export class ReviewNotDueError extends Error {
  constructor(promptId: string) {
    super(`Avis ${promptId} : échéance pas encore atteinte`);
    this.name = "ReviewNotDueError";
  }
}

export async function runReviewTimer(
  input: ReviewTimerInput,
  deps: ReviewTimerDeps,
  step: StepRunner,
): Promise<ReviewTimerOutcome> {
  const { repo } = deps;
  const changed = () => toOutgoing(inquiryChanged.create({ inquiryId: input.inquiryId }));

  // 1. Email d'attente.
  const schedule = await step.run("pending-email", async () => {
    const prompt = await repo.getReviewPrompt(input.promptId);
    if (prompt.resolution) return { resolved: true, dueAt: prompt.dueAt, relaunchAt: prompt.relaunchAt, email: null };
    const result = await deps.gateway.send({
      kind: "review_pending",
      idempotencyKey: reviewPendingKey(input.bookingId),
      prospectId: prompt.prospectId,
      inquiryId: prompt.inquiryId,
      render: (ctx) =>
        reviewPendingEmail({ startAt: new Date(prompt.view.startAt), dueAt: new Date(prompt.dueAt) }, ctx),
    });
    return { resolved: false, dueAt: prompt.dueAt, relaunchAt: prompt.relaunchAt, email: result.status };
  });
  if (schedule.resolved) return { status: "resolved_before_notice" };

  // 2. Notification Telegram.
  const notice = await step.run("notify", async () => {
    const prompt = await repo.getReviewPrompt(input.promptId);
    if (prompt.resolution) return "resolved";
    if (prompt.messageId === null) {
      const { messageId } = await deps.telegram.sendMessage(reviewPromptMessage(prompt.view));
      await repo.setPromptMessage(input.promptId, "message_id", messageId);
    }
    // Résolu pendant l'envoi : le réconciliateur doit mettre ce message à jour.
    return (await repo.getReviewPrompt(input.promptId)).resolution ? "resolved_meanwhile" : "sent";
  });
  if (notice === "resolved") return { status: "resolved_before_notice" };
  if (notice === "resolved_meanwhile") {
    await step.sendEvent("changed-after-notice", changed());
    return { status: "already_resolved" };
  }

  // 3. Relance, seulement si elle tombe avant l'échéance (calculé à la création de l'avis).
  if (schedule.relaunchAt) {
    await step.sleepUntil("wait-relaunch", new Date(schedule.relaunchAt));
    await step.run("relaunch", async () => {
      const prompt = await repo.getReviewPrompt(input.promptId);
      if (prompt.resolution || prompt.relaunchMessageId !== null) return "skipped";
      const { messageId } = await deps.telegram.sendMessage({
        ...reviewRelaunchMessage(prompt.view),
        ...(prompt.messageId !== null ? { replyTo: prompt.messageId } : {}),
      });
      await repo.setPromptMessage(input.promptId, "relaunch_message_id", messageId);
      const after = await repo.getReviewPrompt(input.promptId);
      if (after.resolution) {
        // Résolu pendant l'envoi : la relance perd ses boutons tout de suite.
        await deps.telegram.editMessageText(messageId, relaunchResolvedMessage(after.view, after.resolution));
      }
      return "sent";
    });
  }

  // 4. Défaut à l'échéance.
  await step.sleepUntil("wait-deadline", new Date(schedule.dueAt));
  const outcome = await step.run("default", async () => {
    const result = await repo.resolveReview(input.promptId, "default", input.bookingId);
    // Horloges légèrement décalées : nouvel essai de l'étape dans quelques secondes.
    if (result.outcome === "not_due") throw new ReviewNotDueError(input.promptId);
    return result.outcome;
  });
  if (outcome === "resolved") await step.sendEvent("changed-after-default", changed());
  log.info("review_timer.finished", { promptId: input.promptId, outcome });
  return { status: outcome === "resolved" ? "defaulted" : outcome };
}
