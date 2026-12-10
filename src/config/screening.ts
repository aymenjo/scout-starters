import type { AnswerKey } from "./booking-fields";

/**
 * Cas évidents, versionnés dans le repo (docs/PRD.md, « Cas évidents »).
 *
 * Les options sont celles du formulaire de routage Cal.com, à recopier à
 * l'identique dans Cal.com : Scout les reconnaît en ignorant la casse et
 * les espaces insécables (src/lib/domain/screening.ts). Une option inconnue
 * n'écarte jamais : Claude décide.
 *
 * Les mêmes règles s'appliquent au formulaire (écarté avant l'agenda) et aux
 * réservations (refusées sans appel à Claude).
 */

/** Change dès qu'une règle change : enregistrée avec chaque décision de règle. */
export const SCREENING_RULES_VERSION = "2026-12-10";

/** Options des questions fermées, dans l'ordre du formulaire. */
export const screeningOptions = {
  companySize: [
    "Particulier (pas d'entreprise)",
    "Indépendant (je travaille seul)",
    "2 à 4 personnes",
    "5 à 10 personnes",
    "11 à 50 personnes",
    "Plus de 50 personnes",
  ],
  budget: ["Moins de 3 000 € HT", "De 3 000 à 10 000 € HT", "Plus de 10 000 € HT", "Je ne sais pas encore"],
  start: ["Dès que possible", "Dans les 3 mois", "Dans 3 à 6 mois", "Dans plus de 6 mois", "Je ne sais pas"],
  decisionMaker: ["Moi", "Moi avec un associé", "Quelqu'un d'autre"],
} as const satisfies Partial<Record<AnswerKey, readonly string[]>>;

export type ClosedQuestion = keyof typeof screeningOptions;

/** Questions qui peuvent écarter : jamais « Qui décide », jamais le besoin. */
export type ScreeningQuestion = Exclude<ClosedQuestion, "decisionMaker">;

/** Motifs d'un cas évident. */
export type ScreeningReason =
  | "individual"
  | "solo_freelancer"
  | "company_too_large"
  | "budget_below_minimum"
  | "start_too_far"
  | "start_unknown";

/** Option → motif, par question. Le type interdit toute règle sur « Qui décide » ou le besoin. */
export type ScreeningRules = {
  [Q in ScreeningQuestion]: Partial<Record<(typeof screeningOptions)[Q][number], ScreeningReason>>;
};

/**
 * Zones grises, laissées à Claude : un budget « Je ne sais pas encore » et
 * une taille « 2 à 4 personnes » ne sont pas des cas évidents.
 */
export const screeningRules = {
  companySize: {
    "Particulier (pas d'entreprise)": "individual",
    "Indépendant (je travaille seul)": "solo_freelancer",
    "Plus de 50 personnes": "company_too_large",
  },
  budget: { "Moins de 3 000 € HT": "budget_below_minimum" },
  start: { "Dans plus de 6 mois": "start_too_far", "Je ne sais pas": "start_unknown" },
} as const satisfies ScreeningRules;

/**
 * Priorité quand plusieurs critères écartent : l'ordre des routes du
 * formulaire, pour que l'écran de Cal.com et l'email de Scout concordent.
 */
export const SCREENING_PRIORITY: readonly ScreeningReason[] = [
  "individual",
  "solo_freelancer",
  "company_too_large",
  "budget_below_minimum",
  "start_too_far",
  "start_unknown",
];
