/**
 * Règles temporelles, pures (docs/PLAN.md). Dates en UTC ; tout calcul qui
 * dépend de « maintenant » se fait dans une étape Inngest, pour que les
 * relectures restent déterministes.
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** Durées du doute. Réglables en dev (REVIEW_*_MINUTES), jamais en prod. */
export interface ReviewTimings {
  /** Sans réponse, confirmation par défaut au plus tard à réception + timeoutMs. */
  timeoutMs: number;
  /** Relance du consultant à notification + relaunchMs, si c'est avant l'échéance. */
  relaunchMs: number;
}

export const DEFAULT_REVIEW_TIMINGS: ReviewTimings = { timeoutMs: DAY_MS, relaunchMs: 4 * HOUR_MS };

/** L'échéance d'un doute tombe au plus tard 2 h avant le rendez-vous. */
export const REVIEW_MARGIN_MS = 2 * HOUR_MS;

/** Échéance d'un doute = min(réception + 24 h, début − 2 h). */
export function reviewDeadline(receivedAt: Date, startAt: Date, timings: ReviewTimings = DEFAULT_REVIEW_TIMINGS): Date {
  return new Date(Math.min(receivedAt.getTime() + timings.timeoutMs, startAt.getTime() - REVIEW_MARGIN_MS));
}

/** Relance à notification + 4 h, seulement si c'est avant l'échéance ; sinon null. */
export function reviewRelaunch(
  notifiedAt: Date,
  dueAt: Date,
  timings: ReviewTimings = DEFAULT_REVIEW_TIMINGS,
): Date | null {
  const at = notifiedAt.getTime() + timings.relaunchMs;
  return at < dueAt.getTime() ? new Date(at) : null;
}

// ---------------------------------------------------------------------------
// Rappels
// ---------------------------------------------------------------------------

export type ReminderKind = "day_before" | "hour_before";

export const REMINDER_KINDS: readonly ReminderKind[] = ["day_before", "hour_before"];

/** Moment visé : la veille (début − 24 h), le jour même (début − 1 h). */
const REMINDER_OFFSET_MS: Record<ReminderKind, number> = { day_before: DAY_MS, hour_before: HOUR_MS };

/**
 * Au-delà, le rappel n'a plus de sens et il est sauté : début − 23 h pour la
 * veille (ex. confirmation par défaut tardive), début − 30 min pour le jour.
 */
const REMINDER_LATEST_MS: Record<ReminderKind, number> = { day_before: 23 * HOUR_MS, hour_before: 30 * MINUTE_MS };

export function reminderTime(kind: ReminderKind, startAt: Date): Date {
  return new Date(startAt.getTime() - REMINDER_OFFSET_MS[kind]);
}

/** Le rappel peut-il encore partir maintenant ? */
export function isReminderTimely(kind: ReminderKind, now: Date, startAt: Date): boolean {
  return now.getTime() <= startAt.getTime() - REMINDER_LATEST_MS[kind];
}

export type ReminderPlan = Record<ReminderKind, Date | null>;

/**
 * Rappels d'un rendez-vous confirmé :
 * - la veille, à début − 24 h ; sauté si la réservation a été faite moins de
 *   24 h avant le début, ou si l'on est déjà après début − 23 h ;
 * - le jour même, à début − 1 h ; sauté après début − 30 min.
 */
export function reminderPlan(now: Date, startAt: Date, bookedAt: Date): ReminderPlan {
  const bookedLate = bookedAt.getTime() > reminderTime("day_before", startAt).getTime();
  return {
    day_before: !bookedLate && isReminderTimely("day_before", now, startAt) ? reminderTime("day_before", startAt) : null,
    hour_before: isReminderTimely("hour_before", now, startAt) ? reminderTime("hour_before", startAt) : null,
  };
}

/** Sommeil durable par tranches d'au plus 6 jours (rendez-vous lointains). */
export const MAX_SLEEP_MS = 6 * DAY_MS;

export function nextWake(now: Date, target: Date): Date {
  return new Date(Math.min(target.getTime(), now.getTime() + MAX_SLEEP_MS));
}

// ---------------------------------------------------------------------------
// Fiche avant l'appel
// ---------------------------------------------------------------------------

/** Fiche préparée 3 h avant le rendez-vous, envoyée 1 h avant. */
export const BRIEF_PREPARE_BEFORE_MS = 3 * HOUR_MS;
export const BRIEF_SEND_BEFORE_MS = HOUR_MS;

export interface BriefPlan {
  prepareAt: Date;
  sendAt: Date;
}

/**
 * Préparée à début − 3 h, envoyée à début − 1 h ; tout de suite si l'on est
 * déjà passé (rendez-vous confirmé tard). Null une fois le rendez-vous
 * commencé : une fiche n'a plus de sens.
 */
export function briefPlan(now: Date, startAt: Date): BriefPlan | null {
  if (now.getTime() >= startAt.getTime()) return null;
  const at = (offset: number) => new Date(Math.max(now.getTime(), startAt.getTime() - offset));
  return { prepareAt: at(BRIEF_PREPARE_BEFORE_MS), sendAt: at(BRIEF_SEND_BEFORE_MS) };
}
