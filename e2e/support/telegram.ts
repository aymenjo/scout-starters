import { randomUUID } from "node:crypto";
import { DEV_TELEGRAM_CHAT_ID, DEV_TELEGRAM_WEBHOOK_SECRET } from "@/lib/env";
import type { Attendance } from "@/lib/domain/types";
import { attendanceCallbackData, reviewCallbackData } from "@/lib/telegram/messages";
import { TELEGRAM_SECRET_HEADER } from "@/lib/telegram/webhook";
import { APP_URL } from "./stack";

/** Clics du consultant sur les boutons Telegram, envoyés au webhook local. */

export interface ClickOptions {
  secret?: string;
  chatId?: string;
  /** Identifiant du clic : le réutiliser simule un renvoi de Telegram. */
  callbackId?: string;
}

export function click(
  promptId: string,
  answer: "accepted" | "refused",
  options: ClickOptions = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  return send(reviewCallbackData(answer, promptId), options);
}

/** Clic sur un bouton de présence. */
export function clickAttendance(
  promptId: string,
  attendance: Attendance,
  options: ClickOptions = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  return send(attendanceCallbackData(attendance, promptId), options);
}

async function send(data: string, options: ClickOptions): Promise<{ status: number; json: Record<string, unknown> }> {
  const chatId = Number(options.chatId ?? DEV_TELEGRAM_CHAT_ID);
  const update = {
    update_id: Math.floor(Date.now() / 1000),
    callback_query: {
      id: options.callbackId ?? randomUUID(),
      from: { id: chatId, is_bot: false, first_name: "Consultant" },
      message: { message_id: 1, date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: "private" } },
      chat_instance: "e2e",
      data,
    },
  };
  const response = await fetch(`${APP_URL}/api/webhooks/telegram`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [TELEGRAM_SECRET_HEADER]: options.secret ?? DEV_TELEGRAM_WEBHOOK_SECRET,
    },
    body: JSON.stringify(update),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}
