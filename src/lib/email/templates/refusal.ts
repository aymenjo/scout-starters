import { formatParisDateTime } from "@/lib/dates";
import { button, greeting, link, list, p, type EmailMessage } from "@/lib/email/layout";
import type { RenderContext } from "@/lib/email/types";
import type { AlternativeKind } from "@/lib/domain/types";

export interface RefusalInput {
  alternative: AlternativeKind;
  /** Créneau libéré (réservation refusée) ; null pour un écarté du formulaire, qui n'a pas réservé. */
  startAt: Date | null;
}

/**
 * Refus bienveillant avec une alternative : réservation non qualifiée, ou
 * cas évident écarté par le formulaire. Le motif interne n'est jamais
 * repris tel quel : seule l'alternative oriente le message.
 */
export function refusalEmail(input: RefusalInput, ctx: RenderContext): EmailMessage {
  const slot = input.startAt ? ` Le créneau du ${formatParisDateTime(input.startAt)} est donc libéré.` : "";
  const intro = p("Merci pour votre demande d'appel découverte et pour le temps pris à répondre aux questions.");
  const closing = p("Je vous souhaite une belle réussite dans votre projet.");

  if (input.alternative === "come_back_later") {
    return {
      subject: "Votre demande d'appel découverte",
      preheader: "Revenez vers moi quand votre projet sera mûr.",
      greeting: greeting(ctx.prospect.name),
      blocks: [
        intro,
        p(
          "Après lecture de vos réponses, il me semble encore un peu tôt pour en parler : je préfère ne pas vous " +
            `faire perdre de temps avec un appel qui arriverait avant que votre projet soit prêt.${slot}`,
        ),
        p("Revenez vers moi quand le projet sera mûr : nous en discuterons avec plaisir."),
        button("Reprendre rendez-vous le moment venu", ctx.consultant.bookingUrl),
        closing,
      ],
    };
  }

  return {
    subject: "Votre demande d'appel découverte",
    preheader: "Quelques ressources gratuites pour avancer sur votre projet.",
    greeting: greeting(ctx.prospect.name),
    blocks: [
      intro,
      p(
        "Après lecture de vos réponses, je ne pense pas être la bonne personne pour vous accompagner sur ce projet " +
          `aujourd'hui, et je préfère ne pas vous faire perdre de temps.${slot}`,
      ),
      p("Voici quelques ressources gratuites qui pourraient vous aider à avancer :"),
      list(
        ...ctx.consultant.freeResources.map((resource) =>
          resource.description
            ? [link(resource.title, resource.url), ` : ${resource.description}`]
            : [link(resource.title, resource.url)],
        ),
      ),
      closing,
    ],
  };
}
