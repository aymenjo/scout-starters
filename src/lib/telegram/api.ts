import { z } from "zod";
import { getEnv } from "@/lib/env";
import { log } from "@/lib/log";

/**
 * Client de l'API Bot Telegram, limité à ce dont Scout a besoin : écrire au
 * consultant (HTML, boutons en ligne), modifier un message, acquitter un
 * clic et inscrire le webhook. Le mode fake journalise sans appeler.
 *
 * Le jeton du bot fait partie de l'URL : il n'apparaît jamais dans les
 * erreurs ni dans les logs.
 */

export interface InlineButton {
  text: string;
  /** 1 à 64 octets. */
  callbackData: string;
}

export interface TelegramMessage {
  /** HTML (parse_mode HTML), déjà échappé. Au plus 4 096 caractères. */
  text: string;
  /** Lignes de boutons ; absent = aucun bouton (et retire ceux d'un message modifié). */
  buttons?: InlineButton[][];
}

export interface TelegramApi {
  sendMessage(message: TelegramMessage & { replyTo?: number }): Promise<{ messageId: number }>;
  /** « message is not modified » vaut succès. */
  editMessageText(messageId: number, message: TelegramMessage): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text: string): Promise<void>;
  setWebhook(input: { url: string; secretToken: string; allowedUpdates: string[] }): Promise<void>;
}

export class TelegramApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly description: string | null = null,
  ) {
    super(message);
    this.name = "TelegramApiError";
  }

  /** Erreur réseau, 429 ou 5xx : un nouvel essai a des chances d'aboutir. */
  get retryable(): boolean {
    return this.status === null || this.status === 429 || this.status >= 500;
  }
}

const ResponseSchema = z
  .object({
    ok: z.boolean(),
    result: z.unknown().optional(),
    error_code: z.number().optional(),
    description: z.string().optional(),
  })
  .loose();

const MessageSchema = z.object({ message_id: z.number() }).loose();

function replyMarkup(buttons: InlineButton[][] | undefined) {
  return {
    inline_keyboard: (buttons ?? []).map((row) =>
      row.map((button) => ({ text: button.text, callback_data: button.callbackData })),
    ),
  };
}

export interface LiveTelegramApiOptions {
  token: string;
  chatId: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createLiveTelegramApi(options: LiveTelegramApiOptions): TelegramApi {
  const doFetch = options.fetch ?? fetch;
  const baseUrl = (options.baseUrl ?? "https://api.telegram.org").replace(/\/+$/, "");

  async function call(method: string, body: Record<string, unknown>): Promise<unknown> {
    let response: Response;
    try {
      response = await doFetch(`${baseUrl}/bot${options.token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      });
    } catch (error) {
      throw new TelegramApiError(`Telegram injoignable sur ${method} (${error instanceof Error ? error.name : "erreur"})`, null);
    }
    const text = await response.text();
    let json: z.infer<typeof ResponseSchema> | undefined;
    try {
      json = ResponseSchema.safeParse(JSON.parse(text)).data;
    } catch {
      json = undefined;
    }
    if (!response.ok || !json?.ok) {
      const description = json?.description ?? text.slice(0, 200);
      throw new TelegramApiError(`Telegram ${response.status} sur ${method} : ${description}`, response.status, description);
    }
    return json.result;
  }

  return {
    async sendMessage(message) {
      const result = await call("sendMessage", {
        chat_id: options.chatId,
        text: message.text,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(message.buttons ? { reply_markup: replyMarkup(message.buttons) } : {}),
        ...(message.replyTo ? { reply_parameters: { message_id: message.replyTo, allow_sending_without_reply: true } } : {}),
      });
      const parsed = MessageSchema.safeParse(result);
      if (!parsed.success) throw new TelegramApiError("Telegram : réponse de sendMessage illisible", 502);
      return { messageId: parsed.data.message_id };
    },

    async editMessageText(messageId, message) {
      try {
        await call("editMessageText", {
          chat_id: options.chatId,
          message_id: messageId,
          text: message.text,
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          reply_markup: replyMarkup(message.buttons),
        });
      } catch (error) {
        if (error instanceof TelegramApiError && /message is not modified/i.test(error.description ?? "")) return;
        throw error;
      }
    },

    async answerCallbackQuery(callbackQueryId, text) {
      await call("answerCallbackQuery", { callback_query_id: callbackQueryId, text });
    },

    async setWebhook(input) {
      await call("setWebhook", {
        url: input.url,
        secret_token: input.secretToken,
        allowed_updates: input.allowedUpdates,
      });
    },
  };
}

/** Simulation locale : les messages sont journalisés, avec des identifiants croissants. */
export function createFakeTelegramApi(): TelegramApi {
  let nextId = Math.floor(Date.now() / 1000);
  return {
    async sendMessage(message) {
      const messageId = ++nextId;
      log.info("telegram.fake.send", {
        messageId,
        replyTo: message.replyTo ?? null,
        buttons: message.buttons?.flat().map((button) => `${button.text} → ${button.callbackData}`) ?? [],
        text: message.text,
      });
      return { messageId };
    },
    async editMessageText(messageId, message) {
      log.info("telegram.fake.edit", { messageId, text: message.text });
    },
    async answerCallbackQuery(callbackQueryId, text) {
      log.info("telegram.fake.answer", { callbackQueryId, text });
    },
    async setWebhook(input) {
      log.info("telegram.fake.set_webhook", { url: input.url, allowedUpdates: input.allowedUpdates });
    },
  };
}

let api: TelegramApi | undefined;

export function getTelegramApi(): TelegramApi {
  if (!api) {
    const env = getEnv();
    api =
      env.TELEGRAM_MODE === "live"
        ? createLiveTelegramApi({ token: env.TELEGRAM_BOT_TOKEN as string, chatId: env.TELEGRAM_CHAT_ID as string })
        : createFakeTelegramApi();
  }
  return api;
}
