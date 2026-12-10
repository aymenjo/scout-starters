import type { ConsultantConfig } from "./consultant";

/**
 * « Repêcher » un écarté : un email rédigé à l'avance que le consultant
 * envoie lui-même depuis son client mail (lien `mailto:`), avec le lien de
 * l'event caché « Rendez-vous direct », nom et email pré-remplis. Une
 * réservation par ce lien est confirmée sans analyse.
 */

export interface RescueTarget {
  name: string | null;
  email: string;
}

/** Lien de l'event direct, nom et email pré-remplis (paramètres reconnus par Cal.com). */
export function directBookingLink(consultant: ConsultantConfig, target: RescueTarget): string {
  const url = new URL(consultant.directBookingUrl);
  if (target.name?.trim()) url.searchParams.set("name", target.name.trim());
  url.searchParams.set("email", target.email);
  return url.toString();
}

/** Objet et corps de l'email, au vouvoiement, signés du consultant. */
export function rescueEmail(consultant: ConsultantConfig, target: RescueTarget): { subject: string; body: string } {
  const name = target.name?.trim();
  return {
    subject: "Votre demande d'appel découverte",
    body: [
      name ? `Bonjour ${name},` : "Bonjour,",
      "",
      "Vous m'aviez fait part de votre projet il y a quelques jours. En relisant votre demande, j'aimerais en échanger avec vous de vive voix.",
      "",
      "Si vous êtes partant, vous pouvez réserver directement un créneau ici :",
      directBookingLink(consultant, target),
      "",
      "Bien à vous,",
      consultant.name,
      consultant.title,
    ].join("\n"),
  };
}

/** Lien `mailto:` qui ouvre l'email déjà rédigé. */
export function rescueMailto(consultant: ConsultantConfig, target: RescueTarget): string {
  const { subject, body } = rescueEmail(consultant, target);
  return `mailto:${target.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
