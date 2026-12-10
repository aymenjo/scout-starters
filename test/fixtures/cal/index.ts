import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Payloads Cal.com enregistrés, rejouables avec `npm run replay:cal`. */
export const calFixtures = {
  qualified: "booking-requested-qualified.json",
  startTooFar: "booking-requested-start-too-far.json",
  budget: "booking-requested-budget.json",
  noConsent: "booking-requested-no-consent.json",
  review: "booking-requested-review.json",
  analysisFailure: "booking-requested-analysis-failure.json",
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
