/**
 * Champs de réservation Cal.com lus par Scout, versionnés dans le repo.
 *
 * Chaque clé est l'identifiant (slug) d'un champ de l'event type « Appel
 * découverte ». Les champs cachés sont pré-remplis depuis le formulaire de
 * routage. À aligner sur la configuration Cal.com : un slug absent du
 * payload donne une réponse vide, jamais une erreur.
 */
export const bookingFields = {
  company: "entreprise",
  website: "site",
  role: "role",
  companySize: "taille",
  budget: "budget",
  start: "demarrage",
  decisionMaker: "decideur",
  need: "besoin",
  consent: "consentement",
} as const;

/** Libellés des réponses du questionnaire, dans l'ordre présenté à l'analyse. */
export const answerLabels = {
  companySize: "Taille de l'entreprise",
  budget: "Budget",
  start: "Démarrage souhaité",
  decisionMaker: "Qui décide",
  need: "Besoin",
} as const;

export type AnswerKey = keyof typeof answerLabels;

/**
 * Valeurs du champ de consentement qui valent accord (case cochée, ou choix
 * « Oui » pré-rempli depuis le formulaire de routage).
 */
export const CONSENT_VALUES = ["true", "oui", "yes", "on", "1", "j'accepte"];
