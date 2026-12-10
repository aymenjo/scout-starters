/**
 * Simule un clic du consultant sur un bouton Telegram, envoyé au webhook
 * local avec le secret (TELEGRAM_WEBHOOK_SECRET, sinon la valeur de dev).
 *
 *   npm run replay:telegram -- accept|refuse <promptId> [options]          avis sur un doute
 *   npm run replay:telegram -- absent|pertinent|pas-pertinent <promptId>   présence après l'appel
 *
 * L'id de la question (consultant_prompts.id) figure dans les logs
 * `telegram.fake.send` (bouton → rv:a:<id>, at:a:<id>) et dans Studio.
 *
 * Options :
 *   --bad-secret     envoie un mauvais secret (attendu : 401)
 *   --chat <id>      discussion d'origine (défaut : TELEGRAM_CHAT_ID)
 *   --url <url>      cible (défaut : $APP_URL/api/webhooks/telegram)
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { DEV_TELEGRAM_CHAT_ID, DEV_TELEGRAM_WEBHOOK_SECRET } from "../src/lib/env";
import type { Attendance } from "../src/lib/domain/types";
import { attendanceCallbackData, reviewCallbackData } from "../src/lib/telegram/messages";
import { TELEGRAM_SECRET_HEADER } from "../src/lib/telegram/webhook";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "bad-secret": { type: "boolean", default: false },
    chat: { type: "string" },
    url: { type: "string" },
  },
});

const ATTENDANCE: Record<string, Attendance> = { absent: "absent", pertinent: "relevant", "pas-pertinent": "not_relevant" };

const [verb, promptId] = positionals;
const isReview = verb === "accept" || verb === "refuse";
if (!verb || (!isReview && !ATTENDANCE[verb]) || !promptId) {
  console.error(
    "Usage : npm run replay:telegram -- accept|refuse|absent|pertinent|pas-pertinent <promptId> [--bad-secret] [--chat <id>] [--url <url>]",
  );
  process.exit(1);
}
const data = isReview
  ? reviewCallbackData(verb === "accept" ? "accepted" : "refused", promptId)
  : attendanceCallbackData(ATTENDANCE[verb] as Attendance, promptId);

const secret = process.env.TELEGRAM_WEBHOOK_SECRET || DEV_TELEGRAM_WEBHOOK_SECRET;
const chatId = Number(values.chat ?? (process.env.TELEGRAM_CHAT_ID || DEV_TELEGRAM_CHAT_ID));
const url = values.url ?? `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "")}/api/webhooks/telegram`;

const update = {
  update_id: Math.floor(Date.now() / 1000),
  callback_query: {
    id: randomUUID(),
    from: { id: chatId, is_bot: false, first_name: "Consultant" },
    message: { message_id: 1, date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: "private" } },
    chat_instance: "replay",
    data,
  },
};

const response = await fetch(url, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    [TELEGRAM_SECRET_HEADER]: values["bad-secret"] ? `${secret}-faux` : secret,
  },
  body: JSON.stringify(update),
});

console.log(`${response.status} ${await response.text()}`);
process.exit(response.ok ? 0 : 1);
