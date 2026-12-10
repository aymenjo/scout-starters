import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Payloads Cal.com enregistrés, rejouables avec `npm run replay:cal`.
 *
 * ⚠️ `cancelled`, `rescheduled`, `requestedReschedule` et les `form*` sont
 * construits d'après la doc des webhooks Cal.com (version 2021-10-20), en
 * attendant des captures réelles anonymisées depuis webhook_events :
 * annulation, décalage d'une réservation en attente, décalage d'une
 * réservation acceptée, soumission du formulaire de routage.
 */
export const calFixtures = {
  qualified: "booking-requested-qualified.json",
  startTooFar: "booking-requested-start-too-far.json",
  budget: "booking-requested-budget.json",
  noConsent: "booking-requested-no-consent.json",
  review: "booking-requested-review.json",
  analysisFailure: "booking-requested-analysis-failure.json",
  /** Hors périmètre : aucun cas évident, refusé par Claude (Scout). */
  outOfScope: "booking-requested-out-of-scope.json",
  /** Event caché « Rendez-vous direct » (lien « Repêcher », eventTypeId 7654321) : sans les questions du tri. */
  direct: "booking-requested-direct.json",
  /** Annulation par le prospect de `qualified`. */
  cancelled: "booking-cancelled.json",
  /** Décalage de `qualified`, confirmé d'office (BOOKING_RESCHEDULED, ACCEPTED). */
  rescheduled: "booking-rescheduled.json",
  /** Décalage de `review`, à confirmer (BOOKING_REQUESTED avec rescheduleUid). */
  requestedReschedule: "booking-requested-reschedule.json",
  /** Formulaire de routage (FORM_SUBMITTED), d'après la doc Cal.com : un par motif évident. */
  formIndividual: "form-submitted-individual.json",
  formSoloFreelancer: "form-submitted-solo-freelancer.json",
  formCompanyTooLarge: "form-submitted-company-too-large.json",
  formBudget: "form-submitted-budget.json",
  formStartTooFar: "form-submitted-start-too-far.json",
  formStartUnknown: "form-submitted-start-unknown.json",
  /** Zones grises (budget inconnu, 2 à 4 personnes) : envoyé vers l'agenda. */
  formNotEvident: "form-submitted-not-evident.json",
  /** Seul « Qui décide » est défavorable : jamais écarté. */
  formDeciderOnly: "form-submitted-decider-only.json",
} as const;

/** Fixtures du formulaire de routage. */
export type FormFixture = Extract<keyof typeof calFixtures, `form${string}`>;

/** eventTypeId de la fixture `direct` : CAL_DIRECT_EVENT_TYPE_ID des tests. */
export const DIRECT_EVENT_TYPE_ID = "7654321";

export function calFixturePath(name: keyof typeof calFixtures): string {
  return fileURLToPath(new URL(calFixtures[name], import.meta.url));
}

export function readCalFixture(name: keyof typeof calFixtures): string {
  return readFileSync(calFixturePath(name), "utf8");
}

export function loadCalFixture(name: keyof typeof calFixtures): Record<string, unknown> {
  return JSON.parse(readCalFixture(name)) as Record<string, unknown>;
}
