/**
 * Rejoue un payload Cal.com enregistré sur le webhook local, signé avec
 * CAL_WEBHOOK_SECRET (lu dans .env.local).
 *
 *   npm run replay:cal -- <fixture|chemin.json> [options]
 *
 * Fixtures : qualified, startTooFar, budget, noConsent, review, analysisFailure.
 *
 * Options :
 *   --fresh            nouvelle réservation (uid neuf, créneau dans 2 jours)
 *   --email <adresse>  remplace l'email du prospect
 *   --bad-signature    signe avec un mauvais secret (attendu : 401)
 *   --url <url>        cible (défaut : $APP_URL/api/webhooks/cal)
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
    email: { type: "string" },
    "bad-signature": { type: "boolean", default: false },
    url: { type: "string" },
  },
});

const target = positionals[0];
if (!target) {
  console.error(`Usage : npm run replay:cal -- <${Object.keys(calFixtures).join("|")}|chemin.json> [--fresh] [--email <adresse>] [--bad-signature] [--url <url>]`);
  process.exit(1);
}

const path = target in calFixtures ? calFixturePath(target as keyof typeof calFixtures) : target;
const json = JSON.parse(readFileSync(path, "utf8")) as { createdAt?: string; payload: Record<string, unknown> };
const payload = json.payload;

if (values.fresh) {
  const uid = `replay-${randomUUID()}`;
  const duration = Date.parse(String(payload.endTime)) - Date.parse(String(payload.startTime));
  const start = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  start.setUTCMinutes(0, 0, 0);
  payload.uid = uid;
  payload.iCalUID = `${uid}@Cal.com`;
  payload.startTime = start.toISOString();
  payload.endTime = new Date(start.getTime() + duration).toISOString();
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
console.log(`uid : ${String(payload.uid)}`);
process.exit(response.ok ? 0 : 1);
