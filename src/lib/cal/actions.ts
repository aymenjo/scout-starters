import type { BookingStatus } from "@/lib/domain/types";
import { log } from "@/lib/log";
import { CalApiError, type CalApi } from "./api";

/**
 * Actions de Scout sur une réservation Cal.com, avec le cas « déjà dans cet
 * état » : le consultant a pu agir lui-même dans Cal.com, le prospect annuler,
 * ou Cal.com confirmer un décalage d'office. Quand Cal.com refuse l'action
 * (4xx), Scout relit la réservation : si elle n'est plus en attente, l'action
 * est considérée faite et l'appelant aligne la base sur ce que dit Cal.com.
 *
 * Une erreur passagère (réseau, 429, 5xx) remonte telle quelle : l'étape
 * Inngest réessaie.
 */

export type CalAction =
  | { type: "confirm"; uid: string }
  | { type: "decline"; uid: string; reason: string }
  | { type: "cancel"; uid: string; reason: string };

export interface CalOutcome {
  /** Statut de la réservation chez Cal.com après l'action. */
  status: BookingStatus;
  meetingUrl: string | null;
  /** true si Cal.com a refusé l'action et que le statut vient de la relecture. */
  fromLookup: boolean;
}

const TARGET: Record<CalAction["type"], BookingStatus> = {
  confirm: "accepted",
  decline: "rejected",
  cancel: "cancelled",
};

async function perform(cal: CalApi, action: CalAction): Promise<string | null> {
  switch (action.type) {
    case "confirm":
      return (await cal.confirmBooking(action.uid)).meetingUrl;
    case "decline":
      await cal.declineBooking(action.uid, action.reason);
      return null;
    case "cancel":
      await cal.cancelBooking(action.uid, action.reason);
      return null;
  }
}

export async function applyCalAction(cal: CalApi, action: CalAction): Promise<CalOutcome> {
  try {
    const meetingUrl = await perform(cal, action);
    return { status: TARGET[action.type], meetingUrl, fromLookup: false };
  } catch (error) {
    if (!(error instanceof CalApiError) || error.retryable) throw error;

    const booking = await cal.getBooking(action.uid);
    if (booking.status !== "pending") {
      log.info("cal.already_in_state", { calUid: action.uid, action: action.type, status: booking.status });
      return { status: booking.status, meetingUrl: booking.meetingUrl, fromLookup: true };
    }

    // Toujours en attente : une annulation refusée se rabat sur un refus,
    // avec le même motif.
    if (action.type === "cancel") {
      log.warn("cal.cancel_pending_fallback", { calUid: action.uid, err: error });
      await cal.declineBooking(action.uid, action.reason);
      return { status: "rejected", meetingUrl: null, fromLookup: false };
    }
    throw error;
  }
}
