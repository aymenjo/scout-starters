/**
 * Rejoue un payload Cal.com enregistré sur le webhook local, signé avec
 * CAL_WEBHOOK_SECRET (lu dans .env.local).
 *
 *   npm run replay:cal -- <fixture|chemin.json> [options]
 *   npm run replay:cal -- --cancel <uid>
 *   npm run replay:cal -- --reschedule-of <uid> [--auto-confirmed] [--start-in <durée>]
 *
 * Fixtures : qualified, startTooFar, budget, noConsent, review,
 * analysisFailure, cancelled, rescheduled, requestedReschedule.
 *
 * Options :
 *   --fresh               nouvelle réservation (uid neuf, créneau dans 2 jours)
 *   --start-in <durée>    créneau dans <durée> (ex. 24h2m, 62m, 3d)
 *   --email <adresse>     remplace l'email du prospect
 *   --cancel <uid>        annulation de la réservation <uid> (BOOKING_CANCELLED)
 *   --reschedule-of <uid> décalage de <uid> : nouvelle réservation à confirmer
 *                         (BOOKING_REQUESTED avec rescheduleUid), sur la fixture
 *                         donnée (qualified par défaut)
 *   --auto-confirmed      avec --reschedule-of : décalage confirmé d'office
 *                         (BOOKING_RESCHEDULED, ACCEPTED)
 *   --bad-signature       signe avec un mauvais secret (attendu : 401)
 *   --url <url>           cible (défaut : $APP_URL/api/webhooks/cal)
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { signCalPayload } from "../src/lib/cal/signature";
import { calFixturePath, calFixtures } from "../test/fixtures/cal";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    fresh: { type: "boolean", default: false },
    "start-in": { type: "string" },
    email: { type: "string" },
    cancel: { type: "string" },
    "reschedule-of": { type: "string" },
    "auto-confirmed": { type: "boolean", default: false },
    "bad-signature": { type: "boolean", default: false },
    url: { type: "string" },
  },
});

function usage(): never {
  console.error(
    `Usage : npm run replay:cal -- <${Object.keys(calFixtures).join("|")}|chemin.json> [--fresh] [--start-in <durée>] ` +
      "[--email <adresse>] [--cancel <uid>] [--reschedule-of <uid> [--auto-confirmed]] [--bad-signature] [--url <url>]",
  );
  process.exit(1);
}

/** « 24h2m », « 62m », « 3d » → millisecondes. */
function parseDuration(value: string): number {
  const units: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000 };
  let total = 0;
  const rest = value.replace(/(\d+)([dhm])/g, (_match, amount: string, unit: string) => {
    total += Number(amount) * (units[unit] ?? 0);
    return "";
  });
  if (rest.trim() !== "" || total === 0) {
    console.error(`Durée invalide : ${value} (ex. 24h2m, 62m, 3d)`);
    process.exit(1);
  }
  return total;
}

const target = values.cancel ? "cancelled" : (positionals[0] ?? (values["reschedule-of"] ? "qualified" : undefined));
if (!target) usage();

const path = target in calFixtures ? calFixturePath(target as keyof typeof calFixtures) : target;
const json = JSON.parse(readFileSync(path, "utf8")) as {
  triggerEvent: string;
  createdAt?: string;
  payload: Record<string, unknown>;
};
const payload = json.payload;

const fresh = values.fresh || values["reschedule-of"] !== undefined;
if (fresh) {
  const uid = `replay-${randomUUID()}`;
  payload.uid = uid;
  payload.iCalUID = `${uid}@Cal.com`;
}
if (fresh || values["start-in"]) {
  const duration = Date.parse(String(payload.endTime)) - Date.parse(String(payload.startTime));
  const start = values["start-in"]
    ? new Date(Date.now() + parseDuration(values["start-in"]))
    : new Date(Date.now() + 2 * 86_400_000);
  start.setUTCSeconds(0, 0);
  if (!values["start-in"]) start.setUTCMinutes(0);
  payload.startTime = start.toISOString();
  payload.endTime = new Date(start.getTime() + duration).toISOString();
  json.createdAt = new Date().toISOString();
}

if (values["reschedule-of"]) {
  payload.rescheduleUid = values["reschedule-of"];
  if (values["auto-confirmed"]) {
    json.triggerEvent = "BOOKING_RESCHEDULED";
    payload.status = "ACCEPTED";
  } else {
    json.triggerEvent = "BOOKING_REQUESTED";
    payload.status = "PENDING";
  }
}

if (values.cancel) {
  payload.uid = values.cancel;
  json.createdAt = new Date().toISOString();
}

if (values.email) {
  const responses = payload.responses as Record<string, { value?: unknown }> | undefined;
  if (responses?.email) responses.email.value = values.email;
  const attendees = payload.attendees as Array<{ email?: string }> | undefined;
  if (attendees?.[0]) attendees[0].email = values.email;
}

const secret = process.env.CAL_WEBHOOK_SECRET;
if (!secret) {
  console.error("CAL_WEBHOOK_SECRET manquant (.env.local).");
  process.exit(1);
}

const body = JSON.stringify(json);
const signature = signCalPayload(body, values["bad-signature"] ? `${secret}-faux` : secret);
const url = values.url ?? `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "")}/api/webhooks/cal`;

const response = await fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-cal-signature-256": signature, "User-Agent": "scout-replay" },
  body,
});

console.log(`${response.status} ${await response.text()}`);
console.log(`${json.triggerEvent} · uid : ${String(payload.uid)} · début : ${String(payload.startTime)}`);
process.exit(response.ok ? 0 : 1);
