import { formatParisDate, formatParisDateTime } from "@/lib/dates";
import { greeting, p, type EmailMessage } from "@/lib/email/layout";
import type { RenderContext } from "@/lib/email/types";

export interface ReviewPendingInput {
  startAt: Date;
  /** Heure limite : sans réponse du consultant, le rendez-vous est confirmé. */
  dueAt: Date;
}

/**
 * Attente d'un avis : le prospect sait quand il aura sa réponse. Ni le doute
 * ni son motif ne sont évoqués.
 */
export function reviewPendingEmail(input: ReviewPendingInput, ctx: RenderContext): EmailMessage {
  const due = formatParisDateTime(input.dueAt);
  return {
    subject: `Votre demande d'appel découverte : réponse d'ici le ${formatParisDate(input.dueAt)}`,
    preheader: `Vous aurez ma réponse au plus tard le ${due} (heure de Paris).`,
    greeting: greeting(ctx.prospect.name),
    blocks: [
      p(`Merci pour votre demande d'appel découverte pour le ${formatParisDateTime(input.startAt)}.`),
      p(`Je prends le temps de relire vos réponses : vous aurez ma réponse au plus tard le ${due} (heure de Paris).`),
      p("Le créneau reste réservé pour vous d'ici là."),
    ],
  };
}
