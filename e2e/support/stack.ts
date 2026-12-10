import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DIRECT_EVENT_TYPE_ID } from "../../test/fixtures/cal";

/** Pile locale de la suite de bout en bout. */

export const APP_URL = "http://localhost:3000";
export const INNGEST_URL = "http://127.0.0.1:8288";
export const MAILPIT_URL = "http://127.0.0.1:54324";

export const LOG_DIR = fileURLToPath(new URL("../../test-results/e2e/", import.meta.url));
export const NEXT_LOG = `${LOG_DIR}next.log`;
export const INNGEST_LOG = `${LOG_DIR}inngest.log`;

/** Durées du doute raccourcies : relance à 30 s, défaut à 90 s. */
export const REVIEW_RELAUNCH_MS = 30_000;
export const REVIEW_TIMEOUT_MS = 90_000;

/**
 * Environnement imposé au serveur de la suite, par-dessus `.env.local` :
 * Cal.com, Claude et Telegram simulés, emails vers Mailpit.
 */
export const E2E_SERVER_ENV: Record<string, string> = {
  // Vitest impose NODE_ENV=test, avec lequel next dev réécrit tsconfig.json.
  NODE_ENV: "development",
  APP_URL,
  INNGEST_DEV: "1",
  CAL_API_MODE: "fake",
  ANALYZER_MODE: "fake",
  EMAIL_TRANSPORT: "smtp",
  TELEGRAM_MODE: "fake",
  BRIEF_MODE: "fake",
  // Event caché « Rendez-vous direct » : eventTypeId de la fixture `direct`.
  CAL_DIRECT_EVENT_TYPE_ID: DIRECT_EVENT_TYPE_ID,
  REVIEW_RELAUNCH_MINUTES: String(REVIEW_RELAUNCH_MS / 60_000),
  REVIEW_TIMEOUT_MINUTES: String(REVIEW_TIMEOUT_MS / 60_000),
};

/** Charge `.env.local` (secrets locaux : Supabase, signature Cal.com, jetons). */
export function loadLocalEnv(): void {
  const path = fileURLToPath(new URL("../../.env.local", import.meta.url));
  if (existsSync(path)) process.loadEnvFile(path);
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} manquant (.env.local)`);
  return value;
}
