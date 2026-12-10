import { runBookingBrief } from "@/lib/brief/brief";
import { getBriefGenerator } from "@/lib/brief/generator";
import { getCalApi } from "@/lib/cal/api";
import * as repo from "@/lib/db/repo";
import { getGateway } from "@/lib/email";
import { inngest } from "@/lib/inngest/client";
import { bookingClosed, bookingFollowup } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";
import { sendAlert } from "@/lib/telegram/alerts";
import { getTelegramApi } from "@/lib/telegram/api";

/**
 * Fiche d'un rendez-vous confirmé : préparée 3 h avant, envoyée 1 h avant.
 * Annulée par la fermeture de la réservation (annulation, décalage,
 * remplacement) ; jamais par la désinscription, elle est pour le consultant.
 */
export const bookingBrief = inngest.createFunction(
  {
    id: "booking-brief",
    name: "Fiche avant l'appel",
    triggers: [bookingFollowup],
    cancelOn: [{ event: bookingClosed, if: "async.data.bookingId == event.data.bookingId" }],
    retries: 4,
    onFailure: async ({ event, error, step }) => {
      const { bookingId, inquiryId } = event.data.event.data;
      log.error("brief.failed", { bookingId, err: error });
      await step.run("alert", () =>
        sendAlert(
          { repo, telegram: getTelegramApi() },
          {
            title: "Fiche en échec",
            details: [`Réservation ${bookingId}`, `Erreur : ${error.message.slice(0, 300)}`],
            inquiryId,
            bookingId,
          },
        ),
      );
    },
  },
  async ({ event, step }) =>
    runBookingBrief(
      { bookingId: event.data.bookingId },
      { repo, generator: getBriefGenerator(), gateway: getGateway(), cal: getCalApi(), telegram: getTelegramApi() },
      toStepRunner(step),
    ),
);
