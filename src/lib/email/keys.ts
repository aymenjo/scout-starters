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
