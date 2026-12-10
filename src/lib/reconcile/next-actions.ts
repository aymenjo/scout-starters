import { declineReason, replacedCancelReason } from "@/config/decline-reasons";
import type { ReconcileBooking, ReconcileState } from "@/lib/db/repo";
import type { EmailStatus } from "@/lib/domain/types";

/**
 * Ce qu'il reste à faire pour qu'une demande et le monde extérieur
 * concordent, calculé à partir de l'état relu. Pur : aucun effet, aucune
 * horloge (l'instant de lecture fait partie de l'état).
 *
 * Pour chaque réservation, `closed_reason` est l'intention de Scout et
 * `status` ce que Cal.com a fait ; chaque effet déjà fait est marqué en base
 * (verdict daté, minuteur démarré, rappels et suivi démarrés, fermeture
 * signalée, message synchronisé). Quand tout concorde, la liste est vide.
 *
 * Ordre : Cal.com d'abord (le prospect est prévenu par Cal.com), puis
 * l'email de refus (ou d'écarté du formulaire), l'email « Absent », les
 * avis, les rappels, le suivi (fiche et présence), les fermetures, et en
 * dernier la mise à jour des messages Telegram, une fois le reste fait.
 */

export type Action =
  | { type: "cal_confirm"; bookingId: string; calUid: string }
  | { type: "cal_decline"; bookingId: string; calUid: string; reason: string }
  | { type: "cal_cancel"; bookingId: string; calUid: string; reason: string; closedReason: "replaced" | "declined" }
  | { type: "send_refusal"; bookingId: string }
  | { type: "send_screening"; inquiryId: string }
  | { type: "cancel_review"; promptId: string }
  | { type: "open_review"; bookingId: string }
  | { type: "start_reminders"; bookingId: string }
  | { type: "start_followup"; bookingId: string }
  | { type: "signal_closed"; bookingId: string }
  | { type: "send_no_show"; bookingId: string }
  | { type: "sync_prompt"; promptId: string }
  | { type: "sync_attendance"; promptId: string };

/** Email de refus déjà traité par la passerelle (envoyé, refusé ou rejeté) : jamais retenté. */
const EMAIL_DONE: readonly EmailStatus[] = ["sent", "refused", "rejected"];

export function nextActions(state: ReconcileState): Action[] {
  const now = Date.parse(state.now);
  const { inquiry } = state;
  const upcoming = (booking: ReconcileBooking) => Date.parse(booking.startAt) > now;
  const inCal = (booking: ReconcileBooking) => booking.status === "pending" || booking.status === "accepted";
  // Rappels : seulement à qui peut encore recevoir un email.
  const reachable = inquiry.consentAt !== null && state.prospect.unsubscribedAt === null;

  const cal: Action[] = [];
  const refusal: Action[] = [];
  const noShows: Action[] = [];
  const cancelReviews: Action[] = [];
  const openReviews: Action[] = [];
  const reminders: Action[] = [];
  const followups: Action[] = [];
  const signals: Action[] = [];
  const syncs: Action[] = [];

  for (const booking of state.bookings) {
    const ref = { bookingId: booking.id, calUid: booking.calUid };

    if (booking.closedReason === null) {
      if (!upcoming(booking)) continue;
      switch (inquiry.status) {
        case "qualified":
          if (booking.status === "pending") cal.push({ type: "cal_confirm", ...ref });
          if (booking.status === "accepted" && !booking.remindersStartedAt && reachable) {
            reminders.push({ type: "start_reminders", bookingId: booking.id });
          }
          // Fiche et présence : pour le consultant, même si le prospect n'est plus joignable.
          if (booking.status === "accepted" && !booking.followupStartedAt) {
            followups.push({ type: "start_followup", bookingId: booking.id });
          }
          break;
        case "not_qualified": {
          const reason = declineReason(inquiry.alternative ?? "free_resources");
          if (booking.status === "pending") cal.push({ type: "cal_decline", ...ref, reason });
          if (booking.status === "accepted") cal.push({ type: "cal_cancel", ...ref, reason, closedReason: "declined" });
          break;
        }
        case "in_review": {
          if (!inCal(booking)) break;
          const review = state.reviews.find((r) => r.bookingId === booking.id);
          // Pas encore d'avis, ou avis créé sans que son minuteur ait démarré.
          if (!review || (!review.resolution && !review.timerStartedAt)) {
            openReviews.push({ type: "open_review", bookingId: booking.id });
          }
          break;
        }
        default:
          break;
      }
      continue;
    }

    // Fermée : remplacée → à annuler dans Cal.com, avec un motif qui cite la nouvelle réservation.
    if (booking.closedReason === "replaced" && inCal(booking) && upcoming(booking)) {
      const startAt = state.replacementStartAt ? new Date(state.replacementStartAt) : null;
      cal.push({ type: "cal_cancel", ...ref, reason: replacedCancelReason(startAt), closedReason: "replaced" });
    }
    if (!booking.closedSignaledAt) signals.push({ type: "signal_closed", bookingId: booking.id });
  }

  // Refus : email bienveillant, une fois Cal.com prévenu (réservation refusée par Scout).
  const refusalDone = state.refusalEmail !== null && EMAIL_DONE.includes(state.refusalEmail);
  if (inquiry.status === "not_qualified" && !refusalDone) {
    const declined = state.bookings.filter((b) => b.closedReason === "declined" && !inCal(b)).at(-1);
    if (declined) refusal.push({ type: "send_refusal", bookingId: declined.id });
  }
  // Écarté par le formulaire : même email, sans créneau (il n'a pas réservé).
  if (inquiry.status === "screened_out" && !refusalDone) {
    refusal.push({ type: "send_screening", inquiryId: inquiry.id });
  }

  // Absent : un email pour choisir un nouveau créneau, sauf si le rendez-vous
  // a été fermé ou la demande remplacée depuis (aucun envoi après).
  for (const booking of state.bookings) {
    if (booking.attendance !== "absent" || booking.closedReason !== null || inquiry.status === "replaced") continue;
    const email = state.noShowEmails.find((e) => e.bookingId === booking.id);
    if (!email || !EMAIL_DONE.includes(email.status)) noShows.push({ type: "send_no_show", bookingId: booking.id });
  }

  for (const review of state.reviews) {
    const booking = state.bookings.find((b) => b.id === review.bookingId);
    if (!review.resolution) {
      if (!booking || booking.closedReason !== null || inquiry.status !== "in_review") {
        cancelReviews.push({ type: "cancel_review", promptId: review.id });
      }
    } else if (review.messageId !== null && !review.messageSyncedAt) {
      syncs.push({ type: "sync_prompt", promptId: review.id });
    }
  }

  // Présence renseignée : la question affiche le choix (et le sort de l'email).
  for (const prompt of state.attendancePrompts) {
    const booking = state.bookings.find((b) => b.id === prompt.bookingId);
    if (booking?.attendance && prompt.messageId !== null && !prompt.messageSyncedAt) {
      syncs.push({ type: "sync_attendance", promptId: prompt.id });
    }
  }

  // Les messages Telegram affichent la décision une fois Cal.com et les emails faits.
  const settled = cal.length === 0 && refusal.length === 0 && noShows.length === 0;
  return [
    ...cal,
    ...refusal,
    ...noShows,
    ...cancelReviews,
    ...openReviews,
    ...reminders,
    ...followups,
    ...signals,
    ...(settled ? syncs : []),
  ];
}

/** Libellé court d'une action, pour les identifiants d'étape et les logs. */
export function actionKey(action: Action): string {
  const target = "promptId" in action ? action.promptId : "bookingId" in action ? action.bookingId : action.inquiryId;
  return `${action.type}:${target}`;
}
