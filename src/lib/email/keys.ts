/**
 * Clés d'idempotence des emails. Une seule clé de verdict par demande :
 * ni doublon, ni double verdict (confirmation puis refus) pour une demande.
 */
export function verdictKey(inquiryId: string): string {
  return `verdict:${inquiryId}`;
}
