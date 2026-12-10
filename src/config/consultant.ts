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
  /** Email de l'organisateur dans l'invitation .ics et adresse de réponse. */
  email: string;
  /** Site du consultant, en pied de signature. */
  website: string;
  /** Lien public de prise de rendez-vous (pour « revenez quand le projet sera mûr »). */
  bookingUrl: string;
  /** Titre de l'événement dans l'invitation. */
  meetingTitle: string;
  /** Ressources gratuites proposées aux prospects non qualifiés. */
  freeResources: FreeResource[];
}

export const consultant: ConsultantConfig = {
  name: "Aymen JOUINI",
  title: "Architecte IA & Automatisation",
  email: "aymen@laccelerateuria.com",
  website: "https://laccelerateuria.com",
  bookingUrl: "https://cal.com/aymen.croissanceconsulting/30min?overlayCalendar=true",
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
