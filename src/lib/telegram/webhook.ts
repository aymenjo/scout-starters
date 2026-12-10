import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * Webhook Telegram : Telegram renvoie le `secret_token` donné à setWebhook
 * dans l'en-tête X-Telegram-Bot-Api-Secret-Token. Seuls les clics
 * (callback_query) sont demandés.
 */
export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

/** Comparaison en temps constant (empreintes de même longueur), quel que soit l'en-tête reçu. */
export function verifyTelegramSecret(given: string | null | undefined, expected: string): boolean {
  if (!given || !expected) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

const UpdateSchema = z
  .object({
    update_id: z.number(),
    callback_query: z
      .object({
        id: z.string().min(1),
        from: z.object({ id: z.number() }).loose(),
        message: z
          .object({ message_id: z.number(), chat: z.object({ id: z.number() }).loose() })
          .loose()
          .optional(),
        data: z.string().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

export interface CallbackClick {
  /** Identifiant du clic (callback_query.id), clé de dédoublonnage. */
  id: string;
  /** Discussion d'où vient le clic. */
  chatId: string;
  data: string | null;
}

/** Clic extrait d'une mise à jour Telegram ; null si ce n'en est pas une. */
export function parseCallbackClick(json: unknown): CallbackClick | null {
  const query = UpdateSchema.safeParse(json).data?.callback_query;
  if (!query) return null;
  return {
    id: query.id,
    chatId: String(query.message?.chat.id ?? query.from.id),
    data: query.data ?? null,
  };
}
