import type { CalApi } from "@/lib/cal/api";
import type * as repo from "@/lib/db/repo";
import type { ReminderBooking } from "@/lib/db/repo";
import { isReminderTimely, nextWake, REMINDER_KINDS, reminderPlan, type ReminderKind } from "@/lib/domain/schedule";
import type { Gateway } from "@/lib/email/gateway";
import { reminderKey } from "@/lib/email/keys";
import { reminderDayBeforeEmail, reminderHourBeforeEmail } from "@/lib/email/templates/reminders";
import type { StepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";

/**
 * Rappels d'un rendez-vous confirmé (scout/booking.confirmed) : la veille
 * avec les liens « je décale » / « j'annule », puis une heure avant avec le
 * lien de l'appel (règles dans schedule.ts).
 *
 * Sommeil par tranches d'au plus 6 jours, en relisant la réservation à
 * chaque réveil. Avant chaque envoi, une garde vérifie que la réservation
 * est acceptée, ouverte et que l'horaire n'a pas changé. Une clé
 * d'idempotence par rappel et par réservation : jamais de doublon. Annulés
 * par la fermeture de la réservation ou la désinscription (cancelOn) ; la
 * passerelle refuse de toute façon après une désinscription.
 */

export type RemindersRepo = Pick<typeof repo, "getReminderBooking" | "setMeetingUrl">;

export interface RemindersDeps {
  repo: RemindersRepo;
  gateway: Pick<Gateway, "send">;
  cal: Pick<CalApi, "getBooking">;
  /** Horloge (réglable dans les tests). Lue seulement dans des étapes. */
  now?: () => Date;
}

export interface RemindersOutcome {
  status: "done" | "stopped";
  /** `<rappel>:<issue>` : sent, refused, rejected, duplicate, late. */
  results: string[];
}

/** La réservation peut-elle encore recevoir un rappel ? */
function stillOn(booking: ReminderBooking, startAt: string): boolean {
  return booking.status === "accepted" && booking.closedReason === null && booking.startAt === startAt;
}

/** Lien visio relu dans Cal.com juste avant le rappel du jour ; à défaut, celui connu en base. */
async function freshMeetingUrl(deps: RemindersDeps, booking: ReminderBooking): Promise<{ url: string | null; closed: boolean }> {
  try {
    const remote = await deps.cal.getBooking(booking.calUid);
    if (remote.status === "cancelled" || remote.status === "rejected") return { url: null, closed: true };
    if (remote.meetingUrl && remote.meetingUrl !== booking.meetingUrl) {
      await deps.repo.setMeetingUrl(booking.id, remote.meetingUrl);
    }
    return { url: remote.meetingUrl ?? booking.meetingUrl, closed: false };
  } catch (error) {
    log.warn("reminders.meeting_url_unavailable", { bookingId: booking.id, err: error });
    return { url: booking.meetingUrl, closed: false };
  }
}

export async function runBookingReminders(
  input: { bookingId: string },
  deps: RemindersDeps,
  step: StepRunner,
): Promise<RemindersOutcome> {
  const now = deps.now ?? (() => new Date());
  const load = (id: string) =>
    step.run(id, async () => ({ booking: await deps.repo.getReminderBooking(input.bookingId), now: now().toISOString() }));

  const initial = await load("load");
  const { startAt } = initial.booking;
  const results: string[] = [];
  if (!stillOn(initial.booking, startAt)) return { status: "stopped", results };

  const plan = reminderPlan(new Date(initial.now), new Date(startAt), new Date(initial.booking.createdAt));

  for (const kind of REMINDER_KINDS) {
    const at = plan[kind];
    if (!at) continue;

    // Sommeil par tranches jusqu'au moment du rappel, réservation relue à chaque réveil.
    for (let round = 0; ; round++) {
      const check = await load(`check-${kind}-${round}`);
      if (!stillOn(check.booking, startAt)) return { status: "stopped", results };
      if (Date.parse(check.now) >= at.getTime()) break;
      await step.sleepUntil(`sleep-${kind}-${round}`, nextWake(new Date(check.now), at));
    }

    const result = await step.run(`send-${kind}`, () => sendReminder(kind, input.bookingId, startAt, deps, now));
    if (result === "stopped") return { status: "stopped", results };
    results.push(`${kind}:${result}`);
  }
  return { status: "done", results };
}

async function sendReminder(
  kind: ReminderKind,
  bookingId: string,
  startAt: string,
  deps: RemindersDeps,
  now: () => Date,
): Promise<string> {
  const booking = await deps.repo.getReminderBooking(bookingId);
  if (!stillOn(booking, startAt)) return "stopped";
  if (!isReminderTimely(kind, now(), new Date(startAt))) return "late";

  const base = {
    idempotencyKey: reminderKey(kind, booking.id),
    prospectId: booking.prospectId,
    inquiryId: booking.inquiryId,
  };
  const reminder = { startAt: new Date(startAt), calUid: booking.calUid };

  if (kind === "day_before") {
    const result = await deps.gateway.send({
      ...base,
      kind: "reminder_day_before",
      render: (ctx) => reminderDayBeforeEmail(reminder, ctx),
    });
    return result.status;
  }

  const meeting = await freshMeetingUrl(deps, booking);
  if (meeting.closed) {
    log.warn("reminders.closed_in_cal", { bookingId: booking.id });
    return "stopped";
  }
  const result = await deps.gateway.send({
    ...base,
    kind: "reminder_hour_before",
    render: (ctx) => reminderHourBeforeEmail({ ...reminder, meetingUrl: meeting.url }, ctx),
  });
  return result.status;
}
