import type * as repo from "@/lib/db/repo";
import { log } from "@/lib/log";
import type { CalApi } from "./api";

/**
 * Lien visio relu dans Cal.com juste avant un envoi (rappel du jour, fiche) ;
 * à défaut, celui connu en base. `closed` : Cal.com dit la réservation
 * annulée ou refusée.
 */
export async function freshMeetingUrl(
  deps: { repo: Pick<typeof repo, "setMeetingUrl">; cal: Pick<CalApi, "getBooking"> },
  booking: { id: string; calUid: string; meetingUrl: string | null },
): Promise<{ url: string | null; closed: boolean }> {
  try {
    const remote = await deps.cal.getBooking(booking.calUid);
    if (remote.status === "cancelled" || remote.status === "rejected") return { url: null, closed: true };
    if (remote.meetingUrl && remote.meetingUrl !== booking.meetingUrl) {
      await deps.repo.setMeetingUrl(booking.id, remote.meetingUrl);
    }
    return { url: remote.meetingUrl ?? booking.meetingUrl, closed: false };
  } catch (error) {
    log.warn("cal.meeting_url_unavailable", { bookingId: booking.id, err: error });
    return { url: booking.meetingUrl, closed: false };
  }
}
