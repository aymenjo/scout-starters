import { formatParisDateTime } from "@/lib/dates";
import { button, greeting, p, type EmailMessage } from "@/lib/email/layout";
import type { RenderContext } from "@/lib/email/types";

export interface NoShowInput {
  /** Début du rendez-vous manqué. */
  startAt: Date;
}

/**
 * Après un rendez-vous marqué « Absent » : une seule proposition de
 * reprogrammation, vers le lien public. La nouvelle réservation repasse par
 * le tri (et passe en doute : le prospect a déjà été absent).
 */
export function noShowEmail(input: NoShowInput, ctx: RenderContext): EmailMessage {
  return {
    subject: "Notre rendez-vous manqué",
    preheader: "Si votre projet est toujours d'actualité, choisissez un nouveau créneau.",
    greeting: greeting(ctx.prospect.name),
    blocks: [
      p(
        `Nous avions rendez-vous le ${formatParisDateTime(input.startAt)} (heure de Paris) pour un appel découverte, ` +
          "mais nous ne nous sommes pas retrouvés.",
      ),
      p("Un imprévu arrive à tout le monde. Si votre projet est toujours d'actualité, vous pouvez choisir un nouveau créneau :"),
      button("Choisir un nouveau créneau", ctx.consultant.bookingUrl),
      p("Je ne vous relancerai pas : la suite est entre vos mains."),
    ],
  };
}
