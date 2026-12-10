import { NonRetriableError } from "inngest";
import { applyCalAction, type CalAction, type CalOutcome } from "@/lib/cal/actions";
import { CalApiError, type CalApi } from "@/lib/cal/api";
import type * as repo from "@/lib/db/repo";
import type { ReconcileState } from "@/lib/db/repo";
import type { BookingClosedReason } from "@/lib/domain/types";
import { reviewDeadline, reviewRelaunch, type ReviewTimings } from "@/lib/domain/schedule";
import type { Gateway } from "@/lib/email/gateway";
import { noShowKey, verdictKey } from "@/lib/email/keys";
import { noShowEmail } from "@/lib/email/templates/no-show";
import { refusalEmail } from "@/lib/email/templates/refusal";
import { bookingClosed, bookingConfirmed, bookingFollowup, reviewRequested, toOutgoing } from "@/lib/inngest/events";
import type { StepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";
import { TelegramApiError, type TelegramApi } from "@/lib/telegram/api";
import { attendanceResolvedMessage, relaunchResolvedMessage, reviewResolvedMessage } from "@/lib/telegram/messages";
import { actionKey, nextActions, type Action } from "./next-actions";

/**
 * Réconciliation d'une demande : la seule fonction qui agit vers l'extérieur
 * (Cal.com, emails de refus, d'écarté et « Absent », Telegram, minuteurs,
 * rappels et suivi). Une exécution à la fois par demande.
 *
 * Par passes : relire l'état (une étape), calculer les actions (pure), les
 * exécuter chacune dans sa propre étape, puis relire, jusqu'à ce qu'il n'y
 * ait plus rien à faire. Chaque action change l'état qui l'a fait proposer,
 * donc la boucle converge ; au-delà de MAX_PASSES, c'est un bug.
 */

export type ReconcileRepo = Pick<
  typeof repo,
  | "getReconcileState"
  | "markBookingAccepted"
  | "closeBooking"
  | "markVerdictSent"
  | "createReviewPrompt"
  | "markReviewTimerStarted"
  | "resolveReview"
  | "getReviewPrompt"
  | "markPromptSynced"
  | "getAttendancePrompt"
  | "markRemindersStarted"
  | "markFollowupStarted"
  | "markClosedSignaled"
>;

export interface ReconcileDeps {
  repo: ReconcileRepo;
  cal: CalApi;
  gateway: Pick<Gateway, "send">;
  telegram: Pick<TelegramApi, "editMessageText">;
  timings: ReviewTimings;
}

export interface ReconcileOutcome {
  inquiryId: string;
  passes: number;
  /** Actions exécutées, dans l'ordre (`<type>:<id>`). */
  actions: string[];
}

export const MAX_PASSES = 6;

/** Erreur définitive de Cal.com (4xx) : inutile de réessayer l'étape. */
export function calStep<T>(action: () => Promise<T>): Promise<T> {
  return action().catch((error: unknown) => {
    if (error instanceof CalApiError && !error.retryable) {
      throw new NonRetriableError(error.message, { cause: error });
    }
    throw error;
  });
}

/**
 * Aligne la base sur ce que Cal.com a fait. Si l'action de Scout a eu lieu,
 * la réservation se ferme avec l'intention de Scout (`intent`) ; si Cal.com
 * l'a refusée parce que quelqu'un d'autre avait agi (relecture), avec ce
 * fait : un prospect qui a annulé lui-même ne reçoit pas d'email de refus.
 */
async function applyOutcome(
  deps: ReconcileDeps,
  booking: { id: string; calUid: string },
  outcome: CalOutcome,
  intent: BookingClosedReason | null,
): Promise<void> {
  if (outcome.status === "pending") return;
  if (outcome.status === "accepted") {
    await deps.repo.markBookingAccepted(booking.id, outcome.meetingUrl);
    return;
  }
  const fact: BookingClosedReason = outcome.status === "rejected" ? "declined" : "cancelled";
  const reason = outcome.fromLookup ? fact : (intent ?? fact);
  await deps.repo.closeBooking(booking.calUid, reason, outcome.status);
}

async function calAction(
  deps: ReconcileDeps,
  state: ReconcileState,
  booking: { bookingId: string; calUid: string },
  action: CalAction,
  intent: BookingClosedReason | null,
): Promise<string> {
  const outcome = await calStep(() => applyCalAction(deps.cal, action));
  await applyOutcome(deps, { id: booking.bookingId, calUid: booking.calUid }, outcome, intent);
  // Cal.com prévient le prospect : le verdict est daté quand l'action voulue a eu lieu.
  const verdictGiven =
    (action.type === "confirm" && outcome.status === "accepted") ||
    (intent === "declined" && (outcome.status === "rejected" || (outcome.status === "cancelled" && !outcome.fromLookup)));
  if (verdictGiven) await deps.repo.markVerdictSent(state.inquiry.id);
  return outcome.fromLookup ? `${outcome.status} (relu)` : outcome.status;
}

async function syncPrompt(deps: ReconcileDeps, promptId: string): Promise<string> {
  const prompt = await deps.repo.getReviewPrompt(promptId);
  if (!prompt.resolution || prompt.messageId === null) return "skipped";
  const edits: Array<[number, ReturnType<typeof reviewResolvedMessage>]> = [
    [prompt.messageId, reviewResolvedMessage(prompt.view, prompt.resolution)],
  ];
  if (prompt.relaunchMessageId !== null) {
    edits.push([prompt.relaunchMessageId, relaunchResolvedMessage(prompt.view, prompt.resolution)]);
  }
  for (const [messageId, message] of edits) await editTolerant(deps, promptId, messageId, message);
  await deps.repo.markPromptSynced(promptId);
  return prompt.resolution;
}

/** Erreur Telegram définitive (message supprimé ou trop ancien) : tolérée, c'est cosmétique. */
async function editTolerant(deps: ReconcileDeps, promptId: string, messageId: number, message: Parameters<TelegramApi["editMessageText"]>[1]) {
  try {
    await deps.telegram.editMessageText(messageId, message);
  } catch (error) {
    if (!(error instanceof TelegramApiError) || error.retryable) throw error;
    log.warn("reconcile.prompt_sync_failed", { promptId, messageId, err: error });
  }
}

async function syncAttendance(deps: ReconcileDeps, promptId: string): Promise<string> {
  const prompt = await deps.repo.getAttendancePrompt(promptId);
  const { attendance, noShowEmail } = prompt.view;
  if (!attendance || prompt.messageId === null) return "skipped";
  await editTolerant(deps, promptId, prompt.messageId, attendanceResolvedMessage(prompt.view, attendance, noShowEmail));
  await deps.repo.markPromptSynced(promptId);
  return attendance;
}

async function execute(
  action: Action,
  state: ReconcileState,
  deps: ReconcileDeps,
  step: StepRunner,
  prefix: string,
): Promise<void> {
  const id = `${prefix}:${actionKey(action)}`;
  const { inquiry } = state;

  switch (action.type) {
    case "cal_confirm":
      await step.run(id, () => calAction(deps, state, action, { type: "confirm", uid: action.calUid }, null));
      return;

    case "cal_decline":
      await step.run(id, () =>
        calAction(deps, state, action, { type: "decline", uid: action.calUid, reason: action.reason }, "declined"),
      );
      return;

    case "cal_cancel":
      await step.run(id, () =>
        calAction(deps, state, action, { type: "cancel", uid: action.calUid, reason: action.reason }, action.closedReason),
      );
      return;

    case "send_refusal": {
      const booking = state.bookings.find((b) => b.id === action.bookingId);
      if (!booking) throw new Error(`Réservation ${action.bookingId} absente de l'état`);
      const alternative = inquiry.alternative ?? "free_resources";
      const startAt = new Date(booking.startAt);
      await step.run(id, async () => {
        const result = await deps.gateway.send({
          kind: "booking_declined",
          idempotencyKey: verdictKey(inquiry.id),
          prospectId: inquiry.prospectId,
          inquiryId: inquiry.id,
          render: (ctx) => refusalEmail({ alternative, startAt }, ctx),
        });
        return result.status;
      });
      return;
    }

    case "send_screening": {
      const alternative = inquiry.alternative ?? "free_resources";
      await step.run(id, async () => {
        const result = await deps.gateway.send({
          kind: "screened_out",
          idempotencyKey: verdictKey(inquiry.id),
          prospectId: inquiry.prospectId,
          inquiryId: inquiry.id,
          render: (ctx) => refusalEmail({ alternative, startAt: null }, ctx),
        });
        // Pas de Cal.com ici : le verdict est donné par cet email.
        if (result.status === "sent" || result.status === "duplicate") await deps.repo.markVerdictSent(inquiry.id);
        return result.status;
      });
      return;
    }

    case "send_no_show": {
      const booking = state.bookings.find((b) => b.id === action.bookingId);
      if (!booking) throw new Error(`Réservation ${action.bookingId} absente de l'état`);
      const startAt = new Date(booking.startAt);
      await step.run(id, async () => {
        const result = await deps.gateway.send({
          kind: "no_show",
          idempotencyKey: noShowKey(booking.id),
          prospectId: inquiry.prospectId,
          inquiryId: inquiry.id,
          bookingId: booking.id,
          render: (ctx) => noShowEmail({ startAt }, ctx),
        });
        return result.status;
      });
      return;
    }

    case "cancel_review":
      await step.run(id, async () => (await deps.repo.resolveReview(action.promptId, "cancelled")).outcome);
      return;

    case "open_review": {
      const booking = state.bookings.find((b) => b.id === action.bookingId);
      if (!booking) throw new Error(`Réservation ${action.bookingId} absente de l'état`);
      const prompt = await step.run(`${id}:prompt`, () => {
        // « Maintenant » = instant de la lecture de l'état, mémorisé dans son étape.
        const dueAt = reviewDeadline(new Date(inquiry.receivedAt), new Date(booking.startAt), deps.timings);
        const relaunchAt = reviewRelaunch(new Date(state.now), dueAt, deps.timings);
        return deps.repo.createReviewPrompt({
          inquiryId: inquiry.id,
          bookingId: booking.id,
          dueAt: dueAt.toISOString(),
          relaunchAt: relaunchAt?.toISOString() ?? null,
        });
      });
      await step.sendEvent(
        `${id}:event`,
        toOutgoing(
          reviewRequested.create(
            { inquiryId: inquiry.id, bookingId: booking.id, promptId: prompt.id },
            { id: `review:${booking.id}` },
          ),
        ),
      );
      await step.run(`${id}:mark`, () => deps.repo.markReviewTimerStarted(prompt.id));
      return;
    }

    case "start_reminders":
      await step.sendEvent(
        `${id}:event`,
        toOutgoing(
          bookingConfirmed.create(
            { bookingId: action.bookingId, inquiryId: inquiry.id, prospectId: inquiry.prospectId },
            { id: `reminders:${action.bookingId}` },
          ),
        ),
      );
      await step.run(`${id}:mark`, () => deps.repo.markRemindersStarted(action.bookingId));
      return;

    case "start_followup":
      await step.sendEvent(
        `${id}:event`,
        toOutgoing(
          bookingFollowup.create({ bookingId: action.bookingId, inquiryId: inquiry.id }, { id: `followup:${action.bookingId}` }),
        ),
      );
      await step.run(`${id}:mark`, () => deps.repo.markFollowupStarted(action.bookingId));
      return;

    case "signal_closed":
      await step.sendEvent(
        `${id}:event`,
        toOutgoing(bookingClosed.create({ bookingId: action.bookingId, inquiryId: inquiry.id }, { id: `closed:${action.bookingId}` })),
      );
      await step.run(`${id}:mark`, () => deps.repo.markClosedSignaled(action.bookingId));
      return;

    case "sync_prompt":
      await step.run(id, () => syncPrompt(deps, action.promptId));
      return;

    case "sync_attendance":
      await step.run(id, () => syncAttendance(deps, action.promptId));
      return;
  }
}

export async function reconcileInquiry(
  input: { inquiryId: string },
  deps: ReconcileDeps,
  step: StepRunner,
): Promise<ReconcileOutcome> {
  const done: string[] = [];
  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const prefix = `p${pass}`;
    const state = await step.run(`${prefix}:read`, () => deps.repo.getReconcileState(input.inquiryId));
    const actions = nextActions(state);
    if (actions.length === 0) {
      if (done.length > 0) log.info("reconcile.done", { inquiryId: input.inquiryId, passes: pass, actions: done });
      return { inquiryId: input.inquiryId, passes: pass, actions: done };
    }
    for (const action of actions) {
      await execute(action, state, deps, step, prefix);
      done.push(actionKey(action));
    }
  }
  throw new NonRetriableError(`Réconciliation de la demande ${input.inquiryId} : pas de convergence en ${MAX_PASSES} passes`);
}
