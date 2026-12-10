import { getCalApi } from "@/lib/cal/api";
import * as repo from "@/lib/db/repo";
import { getGateway } from "@/lib/email";
import { inngest } from "@/lib/inngest/client";
import { bookingClosed, bookingConfirmed, prospectOptedOut } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { runBookingReminders } from "@/lib/reminders/reminders";

/**
 * Rappels d'un rendez-vous confirmé. Annulés par la fermeture de la
 * réservation (annulation, décalage, remplacement) et par la désinscription
 * du prospect.
 */
export const bookingReminders = inngest.createFunction(
  {
    id: "booking-reminders",
    name: "Rappels d'un rendez-vous",
    triggers: [bookingConfirmed],
    cancelOn: [
      { event: bookingClosed, if: "async.data.bookingId == event.data.bookingId" },
      { event: prospectOptedOut, if: "async.data.prospectId == event.data.prospectId" },
    ],
    retries: 4,
  },
  async ({ event, step }) =>
    runBookingReminders(
      { bookingId: event.data.bookingId },
      { repo, gateway: getGateway(), cal: getCalApi() },
      toStepRunner(step),
    ),
);
