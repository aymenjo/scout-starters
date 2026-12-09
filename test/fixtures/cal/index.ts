import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Payloads Cal.com enregistrés, rejouables avec `npm run replay:cal`.
 *
 * ⚠️ `cancelled`, `rescheduled` et `requestedReschedule` sont construits
 * d'après la doc des webhooks Cal.com (version 2021-10-20), en attendant des
 * captures réelles anonymisées depuis webhook_events : annulation, décalage
 * d'une réservation en attente, décalage d'une réservation acceptée.
 */
export const calFixtures = {
  qualified: "booking-requested-qualified.json",
  startTooFar: "booking-requested-start-too-far.json",
  budget: "booking-requested-budget.json",
  noConsent: "booking-requested-no-consent.json",
  review: "booking-requested-review.json",
  analysisFailure: "booking-requested-analysis-failure.json",
  /** Annulation par le prospect de `qualified`. */
  cancelled: "booking-cancelled.json",
  /** Décalage de `qualified`, confirmé d'office (BOOKING_RESCHEDULED, ACCEPTED). */
  rescheduled: "booking-rescheduled.json",
  /** Décalage de `review`, à confirmer (BOOKING_REQUESTED avec rescheduleUid). */
  requestedReschedule: "booking-requested-reschedule.json",
} as const;

export function calFixturePath(name: keyof typeof calFixtures): string {
  return fileURLToPath(new URL(calFixtures[name], import.meta.url));
}

export function readCalFixture(name: keyof typeof calFixtures): string {
  return readFileSync(calFixturePath(name), "utf8");
}

export function loadCalFixture(name: keyof typeof calFixtures): Record<string, unknown> {
  return JSON.parse(readCalFixture(name)) as Record<string, unknown>;
}
