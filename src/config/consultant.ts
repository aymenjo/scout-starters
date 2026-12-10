import { findPlaceholders } from "./placeholders";

/**
 * Identité et contenu du consultant, versionnés dans le repo.
 *
 * ⚠️ À remplir avant le merge sur main (le merge déploie la prod) : toute
 * valeur « A_REMPLACER » fait échouer le build de prod et bloque les envois.
 */
export interface FreeResource {
  title: string;
  url: string;
  description?: string;
}

export interface ConsultantConfig {
  /** Nom qui signe les emails, ex. « Camille Martin ». */
  name: string;
  /** Ligne sous la signature, ex. « Fondateur, Agence Exemple ». */
  title: string;
  /** Adresse de réponse des emails. */
  email: string;
  /**
   * Destinataire des emails au consultant (fiche, récap). L'expéditeur de
   * test Resend ne livre qu'à l'adresse du compte : c'est donc elle.
   */
  notificationEmail: string;
  /** Site du consultant, en pied de signature. */
  website: string;
  /** Lien public de prise de rendez-vous (pour « revenez quand le projet sera mûr »). */
  bookingUrl: string;
  /**
   * Event caché « Rendez-vous direct » (lien « Repêcher ») : confirmé sans
   * analyse. Le nom et l'email du prospect y sont pré-remplis.
   */
  directBookingUrl: string;
  /** Nom du rendez-vous dans les emails de rappel. */
  meetingTitle: string;
  /** Ressources gratuites proposées aux prospects non qualifiés. */
  freeResources: FreeResource[];
}

export const consultant: ConsultantConfig = {
  name: "Aymen JOUINI",
  title: "Architecte IA & Automatisation",
  email: "aymen@laccelerateuria.com",
  notificationEmail: "aymen@croissanceconsulting.com",
  website: "https://laccelerateuria.com",
  bookingUrl: "https://cal.com/aymen.croissanceconsulting/30min?overlayCalendar=true",
  // Slug à vérifier à la création de l'event caché (mise en service de la phase 3).
  directBookingUrl: "https://cal.com/aymen.croissanceconsulting/rendez-vous-direct",
  meetingTitle: "Appel Process Calvaires",
  freeResources: [
    {
      title: "Mon Blog",
      url: "https://crescendo-beige.vercel.app/blog",
    },
  ],
};

/** Champs de la config du consultant encore à remplir. */
export function consultantPlaceholders(config: ConsultantConfig = consultant): string[] {
  return findPlaceholders(config, "consultant");
}
