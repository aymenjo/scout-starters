/**
 * Clés d'idempotence des emails. Une seule clé de verdict par demande :
 * ni doublon, ni double verdict (confirmation puis refus) pour une demande.
 */
export function verdictKey(inquiryId: string): string {
  return `verdict:${inquiryId}`;
}

/** Email d'attente d'un doute : un par réservation soumise au consultant. */
export function reviewPendingKey(bookingId: string): string {
  return `review_pending:${bookingId}`;
}

/** Rappels d'un rendez-vous : un de chaque par réservation (un décalage est une nouvelle réservation). */
export function reminderKey(kind: "day_before" | "hour_before", bookingId: string): string {
  return `reminder:${kind}:${bookingId}`;
}

/** Proposition de reprogrammation après une absence : une par réservation. */
export function noShowKey(bookingId: string): string {
  return `no_show:${bookingId}`;
}

/** Fiche envoyée au consultant avant l'appel : une par réservation (un décalage est une nouvelle réservation). */
export function briefKey(bookingId: string): string {
  return `brief:${bookingId}`;
}

/** Récap du lundi : un par semaine (date du lundi qui ouvre la semaine récapitulée, heure de Paris). */
export function recapWeekKey(weekStart: string): string {
  return `recap:week:${weekStart}`;
}

/** Récap déclenché à la main : un par demande (rejouer la démo = nouvelle demande). */
export function recapManualKey(requestId: string): string {
  return `recap:manual:${requestId}`;
}
