/**
 * Demande un récap au consultant (scout/recap.requested), pour la démo.
 *
 *   npm run recap -- [--previous-week] [--from <iso>] [--to <iso>] [--request-id <id>]
 *
 * Par défaut : les 7 derniers jours. `--previous-week` : la semaine écoulée,
 * heure de Paris (celle du récap du lundi). Chaque lancement a son propre
 * requestId, donc son propre récap ; relancer avec le même `--request-id`
 * n'en envoie pas un second. En local, INNGEST_DEV=1 vise le serveur de dev
 * (:8288).
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { parisWeekBounds } from "../src/lib/dates";

// Avant le client Inngest : il lit INNGEST_DEV à sa création (import dynamique).
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const { inngest } = await import("../src/lib/inngest/client");
const { recapRequested } = await import("../src/lib/inngest/events");

const { values } = parseArgs({
  options: {
    "previous-week": { type: "boolean", default: false },
    from: { type: "string" },
    to: { type: "string" },
    "request-id": { type: "string" },
  },
});

const requestId = values["request-id"] ?? randomUUID();
const week = values["previous-week"] ? parisWeekBounds(new Date()) : null;
const from = week?.from.toISOString() ?? values.from;
const to = week?.to.toISOString() ?? values.to;

await inngest.send(recapRequested.create({ requestId, ...(from ? { from } : {}), ...(to ? { to } : {}) }, { id: `recap:${requestId}` }));
console.log(`Récap demandé : requestId=${requestId}${from ? ` from=${from}` : ""}${to ? ` to=${to}` : ""}`);
