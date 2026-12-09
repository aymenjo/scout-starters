/**
 * Simule un clic du consultant sur un bouton Telegram, envoyé au webhook
 * local avec le secret (TELEGRAM_WEBHOOK_SECRET, sinon la valeur de dev).
 *
 *   npm run replay:telegram -- accept|refuse <promptId> [options]
 *
 * L'id de l'avis (consultant_prompts.id) figure dans les logs
 * `telegram.fake.send` (bouton → rv:a:<id>) et dans Studio.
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
import { reviewCallbackData } from "../src/lib/telegram/messages";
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

const [verb, promptId] = positionals;
if ((verb !== "accept" && verb !== "refuse") || !promptId) {
  console.error("Usage : npm run replay:telegram -- accept|refuse <promptId> [--bad-secret] [--chat <id>] [--url <url>]");
  process.exit(1);
}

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
    data: reviewCallbackData(verb === "accept" ? "accepted" : "refused", promptId),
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
