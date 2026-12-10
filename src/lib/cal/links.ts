/**
 * Liens natifs Cal.com envoyés au prospect : « je décale » et « j'annule ».
 * Cal.com prévient ensuite Scout par webhook. L'origine est celle du lien
 * public de réservation du consultant.
 */
export function calBookingLinks(calUid: string, bookingUrl: string): { reschedule: string; cancel: string } {
  const origin = new URL(bookingUrl).origin;
  const uid = encodeURIComponent(calUid);
  return { reschedule: `${origin}/reschedule/${uid}`, cancel: `${origin}/booking/${uid}?cancel=true` };
}
