import type { NextRequest } from "next/server";
import type { Json } from "@/lib/db/database.types";
import {
  findWebhookEvent,
  insertWebhookEvent,
  markWebhookEvent,
  recordAttendance,
  resolveReview,
  type AttendanceOutcome,
  type ResolveOutcome,
  type WebhookEventRef,
} from "@/lib/db/repo";
import { getEnv } from "@/lib/env";
import { inngest } from "@/lib/inngest/client";
import { inquiryChanged, reviewAnswered } from "@/lib/inngest/events";
import { log } from "@/lib/log";
import { getTelegramApi } from "@/lib/telegram/api";
import { parseCallbackData } from "@/lib/telegram/messages";
import { parseCallbackClick, TELEGRAM_SECRET_HEADER, verifyTelegramSecret } from "@/lib/telegram/webhook";

/**
 * Clics sur les boutons Telegram du consultant.
 *
 * 1. En-tête X-Telegram-Bot-Api-Secret-Token vérifié en temps constant (sinon 401).
 * 2. Toute discussion autre que TELEGRAM_CHAT_ID est ignorée.
 * 3. Dédoublonnage sur callback_query.id dans webhook_events (source telegram).
 * 4. Avis : resolve_review ; présence : record_attendance (un seul gagnant
 *    dans les deux cas), puis acquittement du clic : « C'est noté » ou
 *    « Déjà traité ».
 * 5. Avis : scout/review.answered (arrête le minuteur) et
 *    scout/inquiry.changed (le réconciliateur agit dans Cal.com et met le
 *    message à jour). Présence : scout/inquiry.changed seul (email
 *    « Absent », message mis à jour). Si l'envoi échoue : 500, Telegram
 *    renvoie le clic, qui est retraité.
 */

function reply(status: number, body: Record<string, string>): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const ANSWERS: Record<ResolveOutcome, string> = {
  resolved: "C'est noté",
  already_resolved: "Déjà traité",
  cancelled: "Réservation annulée ou décalée entre-temps",
  not_due: "Déjà traité",
  mismatch: "Déjà traité",
  not_found: "Avis introuvable",
};

const ATTENDANCE_ANSWERS: Record<AttendanceOutcome, string> = {
  recorded: "C'est noté",
  already_recorded: "Déjà traité",
  cancelled: "Réservation annulée ou décalée entre-temps",
  not_found: "Question introuvable",
};

/** Acquittement au mieux : un clic retraité a déjà pu être acquitté ou avoir expiré. */
async function answer(callbackQueryId: string, text: string): Promise<void> {
  try {
    await getTelegramApi().answerCallbackQuery(callbackQueryId, text);
  } catch (error) {
    log.warn("telegram_webhook.answer_failed", { callbackQueryId, err: error });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const env = getEnv();
  if (!verifyTelegramSecret(request.headers.get(TELEGRAM_SECRET_HEADER), env.TELEGRAM_WEBHOOK_SECRET as string)) {
    log.warn("telegram_webhook.bad_secret");
    return reply(401, { error: "secret invalide" });
  }

  const rawBody = await request.text();
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return reply(400, { error: "JSON invalide" });
  }

  const click = parseCallbackClick(json);
  if (!click) return reply(200, { status: "ignored" });
  if (click.chatId !== env.TELEGRAM_CHAT_ID) {
    log.warn("telegram_webhook.other_chat", { chatId: click.chatId });
    return reply(200, { status: "ignored" });
  }
  const action = parseCallbackData(click.data);
  if (!action) {
    await answer(click.id, "Action inconnue");
    return reply(200, { status: "ignored" });
  }

  const externalId = `callback_query:${click.id}`;
  try {
    let event: WebhookEventRef | null = await insertWebhookEvent({
      source: "telegram",
      externalId,
      triggerEvent: "callback_query",
      rawBody,
      payload: json as Json,
      headers: {},
      status: "received",
    });
    const retry = !event;
    if (!event) {
      const existing = await findWebhookEvent(externalId, "telegram");
      // Seul un clic reçu mais pas encore transmis (envoi précédent en échec) est retraité.
      if (!existing || existing.status !== "received") {
        log.info("telegram_webhook.duplicate", { externalId, status: existing?.status ?? null });
        return reply(200, { status: "duplicate" });
      }
      event = existing;
    }

    let outcome: string;
    if (action.type === "review") {
      const result = await resolveReview(action.promptId, action.answer);
      outcome = result.outcome;
      log.info("telegram_webhook.resolved", { promptId: action.promptId, answer: action.answer, outcome });
      await answer(click.id, ANSWERS[result.outcome]);

      const decided = result.outcome === "resolved" || result.outcome === "cancelled";
      if (result.inquiryId && (decided || retry)) {
        await inngest.send([
          reviewAnswered.create({ promptId: action.promptId, inquiryId: result.inquiryId }),
          inquiryChanged.create({ inquiryId: result.inquiryId }),
        ]);
      }
    } else {
      const result = await recordAttendance(action.promptId, action.attendance);
      outcome = result.outcome;
      log.info("telegram_webhook.attendance", { promptId: action.promptId, attendance: action.attendance, outcome });
      await answer(click.id, ATTENDANCE_ANSWERS[result.outcome]);
      // Le réconciliateur envoie l'email « Absent » et met le message à jour.
      if (result.inquiryId && (result.outcome === "recorded" || retry)) {
        await inngest.send(inquiryChanged.create({ inquiryId: result.inquiryId }));
      }
    }
    await markWebhookEvent(event.id, { status: "dispatched", processed: true });
    return reply(200, { status: outcome });
  } catch (error) {
    // 500 : Telegram renvoie le clic, qui sera retraité.
    log.error("telegram_webhook.failed", { externalId, err: error });
    return reply(500, { error: "erreur interne" });
  }
}
