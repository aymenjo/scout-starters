import type * as repo from "@/lib/db/repo";
import type { ReminderBooking } from "@/lib/db/repo";
import { nextWake } from "@/lib/domain/schedule";
import { inquiryChanged, toOutgoing } from "@/lib/inngest/events";
import type { StepRunner } from "@/lib/inngest/steps";
import type { TelegramApi } from "@/lib/telegram/api";
import { attendancePromptMessage } from "@/lib/telegram/messages";

/**
 * Question de présence d'un rendez-vous confirmé (scout/booking.followup) :
 * à la fin du rendez-vous (end_at), trois boutons Telegram. Le clic est
 * traité par le webhook Telegram (record_attendance) puis par le
 * réconciliateur (email « Absent », message mis à jour). Sans réponse : ni
 * relance ni valeur par défaut.
 *
 * Posée même si le prospect s'est désinscrit ; annulée par la fermeture de
 * la réservation (cancelOn), un décalage ayant sa propre question.
 */

export type AttendanceRepo = Pick<
  typeof repo,
  "getReminderBooking" | "createAttendancePrompt" | "getAttendancePrompt" | "setPromptMessage"
>;

export interface AttendanceDeps {
  repo: AttendanceRepo;
  telegram: Pick<TelegramApi, "sendMessage">;
  /** Horloge (réglable dans les tests). Lue seulement dans des étapes. */
  now?: () => Date;
}

export interface AttendanceOutcome {
  status: "asked" | "already_asked" | "stopped";
  promptId: string | null;
}

function stillOn(booking: ReminderBooking, startAt: string): boolean {
  return booking.status === "accepted" && booking.closedReason === null && booking.startAt === startAt;
}

export async function runBookingAttendance(
  input: { bookingId: string },
  deps: AttendanceDeps,
  step: StepRunner,
): Promise<AttendanceOutcome> {
  const now = deps.now ?? (() => new Date());
  const { bookingId } = input;
  const load = (id: string) =>
    step.run(id, async () => ({ booking: await deps.repo.getReminderBooking(bookingId), now: now().toISOString() }));

  const initial = await load("load");
  const { startAt, endAt } = initial.booking;
  const end = new Date(endAt);

  // Sommeil par tranches jusqu'à la fin du rendez-vous, réservation relue à chaque réveil.
  for (let round = 0; ; round++) {
    const check = round === 0 ? initial : await load(`check-${round}`);
    if (!stillOn(check.booking, startAt)) return { status: "stopped", promptId: null };
    if (Date.parse(check.now) >= end.getTime()) break;
    await step.sleepUntil(`sleep-${round}`, nextWake(new Date(check.now), end));
  }

  const asked = await step.run("ask", async () => {
    const booking = await deps.repo.getReminderBooking(bookingId);
    if (!stillOn(booking, startAt)) return null;
    const created = await deps.repo.createAttendancePrompt({ inquiryId: booking.inquiryId, bookingId });
    if (created.messageId !== null) return { promptId: created.id, sent: false, answered: false };
    const { view } = await deps.repo.getAttendancePrompt(created.id);
    const { messageId } = await deps.telegram.sendMessage(
      attendancePromptMessage({ promptId: created.id, prospect: view.prospect, startAt: view.startAt }),
    );
    await deps.repo.setPromptMessage(created.id, "message_id", messageId);
    // Clic arrivé avant que l'id du message soit enregistré ?
    const after = await deps.repo.getAttendancePrompt(created.id);
    return { promptId: created.id, sent: true, answered: after.view.attendance !== null };
  });
  if (!asked) return { status: "stopped", promptId: null };

  // Le réconciliateur n'a pas pu mettre le message à jour sans son id : il le fait maintenant.
  if (asked.answered) {
    await step.sendEvent(
      "inquiry-changed",
      toOutgoing(inquiryChanged.create({ inquiryId: initial.booking.inquiryId }, { id: `attendance-answered:${bookingId}` })),
    );
  }
  return { status: asked.sent ? "asked" : "already_asked", promptId: asked.promptId };
}
