import { runBookingAttendance } from "@/lib/attendance/attendance";
import * as repo from "@/lib/db/repo";
import { inngest } from "@/lib/inngest/client";
import { bookingClosed, bookingFollowup } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";
import { sendAlert } from "@/lib/telegram/alerts";
import { getTelegramApi } from "@/lib/telegram/api";

/**
 * Question de présence à la fin d'un rendez-vous confirmé. Annulée par la
 * fermeture de la réservation ; jamais par la désinscription.
 */
export const bookingAttendance = inngest.createFunction(
  {
    id: "booking-attendance",
    name: "Présence après l'appel",
    triggers: [bookingFollowup],
    cancelOn: [{ event: bookingClosed, if: "async.data.bookingId == event.data.bookingId" }],
    retries: 4,
    onFailure: async ({ event, error, step }) => {
      const { bookingId, inquiryId } = event.data.event.data;
      log.error("attendance.failed", { bookingId, err: error });
      await step.run("alert", () =>
        sendAlert(
          { repo, telegram: getTelegramApi() },
          {
            title: "Question de présence en échec",
            details: [`Réservation ${bookingId}`, `Erreur : ${error.message.slice(0, 300)}`],
            inquiryId,
            bookingId,
          },
        ),
      );
    },
  },
  async ({ event, step }) =>
    runBookingAttendance({ bookingId: event.data.bookingId }, { repo, telegram: getTelegramApi() }, toStepRunner(step)),
);
