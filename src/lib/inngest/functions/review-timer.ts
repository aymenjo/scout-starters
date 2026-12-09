import * as repo from "@/lib/db/repo";
import { getGateway } from "@/lib/email";
import { inngest } from "@/lib/inngest/client";
import { bookingClosed, reviewAnswered, reviewRequested } from "@/lib/inngest/events";
import { toStepRunner } from "@/lib/inngest/steps";
import { runReviewTimer } from "@/lib/review/timer";
import { getTelegramApi } from "@/lib/telegram/api";

/**
 * Minuteur d'un doute. Annulé par la réponse du consultant (sur l'avis) ou
 * par la fermeture de sa réservation (sur la réservation, pas la demande :
 * sinon la fermeture de l'ancienne réservation, après un décalage, tuerait
 * le minuteur de la nouvelle).
 */
export const reviewTimer = inngest.createFunction(
  {
    id: "review-timer",
    name: "Minuteur d'un doute",
    triggers: [reviewRequested],
    cancelOn: [
      { event: reviewAnswered, if: "async.data.promptId == event.data.promptId" },
      { event: bookingClosed, if: "async.data.bookingId == event.data.bookingId" },
    ],
    retries: 4,
  },
  async ({ event, step }) =>
    runReviewTimer(event.data, { repo, gateway: getGateway(), telegram: getTelegramApi() }, toStepRunner(step)),
);
