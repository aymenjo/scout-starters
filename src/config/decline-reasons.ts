import { consultant as defaultConsultant, type ConsultantConfig } from "@/config/consultant";
import type { AlternativeKind } from "@/lib/domain/types";
import { formatParisDateTime } from "@/lib/dates";

/**
 * Motifs transmis à Cal.com, qui les affiche au prospect dans son propre
 * email (refus ou annulation). C'est le seul message que verra un vrai
 * prospect refusé tant que les emails de Scout ne partent que de
 * l'expéditeur de test : il doit donc être bienveillant et porter
 * l'alternative.
 *
 * Deux textes fixes, choisis selon l'alternative. Jamais le motif interne
 * (budget, taille…), qui reste chez Scout.
 */

function resourcesLine(config: ConsultantConfig): string {
  return config.freeResources.map((resource) => `${resource.title} : ${resource.url}`).join(" ; ");
}

export function declineReason(alternative: AlternativeKind, config: ConsultantConfig = defaultConsultant): string {
  if (alternative === "come_back_later") {
    return (
      "Merci pour votre demande et pour vos réponses. Il me semble encore un peu tôt pour en parler : " +
      `revenez vers moi quand votre projet sera mûr, en reprenant rendez-vous ici : ${config.bookingUrl} ` +
      `${config.name}`
    );
  }
  const resources = resourcesLine(config);
  return (
    "Merci pour votre demande et pour vos réponses. Je ne pense pas être la bonne personne pour vous " +
    "accompagner sur ce projet aujourd'hui, et je préfère ne pas vous faire perdre de temps." +
    (resources ? ` Quelques ressources gratuites pour avancer : ${resources}.` : "") +
    ` ${config.name}`
  );
}

/** Motif d'annulation d'une réservation remplacée par une nouvelle réservation du même prospect. */
export function replacedCancelReason(newStartAt: Date | null): string {
  return newStartAt
    ? `Remplacée par votre nouvelle réservation du ${formatParisDateTime(newStartAt)} (heure de Paris).`
    : "Remplacée par votre nouvelle réservation.";
}
