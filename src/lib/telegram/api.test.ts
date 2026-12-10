import { describe, expect, it, vi } from "vitest";
import { createLiveTelegramApi, TelegramApiError } from "./api";

function reply(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

const TOKEN = "123456:SECRET-TOKEN";
const options = { token: TOKEN, chatId: "424242", baseUrl: "https://tg.example" };

function call(fetch: ReturnType<typeof reply>, index = 0) {
  const [url, init] = fetch.mock.calls[index] as unknown as [string, RequestInit];
  return { url, body: JSON.parse(String(init.body)) as Record<string, unknown> };
}

describe("API Bot Telegram", () => {
  it("envoie en HTML à la discussion du consultant, avec boutons et réponse à un message", async () => {
    const fetch = reply(200, { ok: true, result: { message_id: 77 } });
    const api = createLiveTelegramApi({ ...options, fetch });
    const result = await api.sendMessage({
      text: "<b>Avis</b>",
      buttons: [[{ text: "Accepter", callbackData: "rv:a:x" }]],
      replyTo: 12,
    });
    expect(result).toEqual({ messageId: 77 });
    const { url, body } = call(fetch);
    expect(url).toBe(`https://tg.example/bot${TOKEN}/sendMessage`);
    expect(body).toMatchObject({
      chat_id: "424242",
      text: "<b>Avis</b>",
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "Accepter", callback_data: "rv:a:x" }]] },
      reply_parameters: { message_id: 12, allow_sending_without_reply: true },
    });
  });

  it("modifier un message retire les boutons ; « message is not modified » vaut succès", async () => {
    const fetch = reply(400, { ok: false, error_code: 400, description: "Bad Request: message is not modified: same content" });
    const api = createLiveTelegramApi({ ...options, fetch });
    await expect(api.editMessageText(77, { text: "Décidé" })).resolves.toBeUndefined();
    expect(call(fetch).body).toMatchObject({ message_id: 77, reply_markup: { inline_keyboard: [] } });
  });

  it("autre erreur 400 : définitive ; 429 et 5xx : à réessayer ; jamais le jeton dans le message", async () => {
    const notFound = createLiveTelegramApi({
      ...options,
      fetch: reply(400, { ok: false, error_code: 400, description: "Bad Request: message to edit not found" }),
    });
    const error400 = await notFound.editMessageText(1, { text: "x" }).catch((e: unknown) => e);
    expect(error400).toBeInstanceOf(TelegramApiError);
    expect((error400 as TelegramApiError).retryable).toBe(false);
    expect((error400 as Error).message).not.toContain(TOKEN);

    const limited = createLiveTelegramApi({ ...options, fetch: reply(429, { ok: false, error_code: 429, description: "Too Many Requests" }) });
    expect(((await limited.sendMessage({ text: "x" }).catch((e: unknown) => e)) as TelegramApiError).retryable).toBe(true);
  });

  it("erreur réseau : à réessayer, sans le jeton", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError(`fetch failed for https://tg.example/bot${TOKEN}/sendMessage`);
    });
    const error = await createLiveTelegramApi({ ...options, fetch }).sendMessage({ text: "x" }).catch((e: unknown) => e);
    expect((error as TelegramApiError).retryable).toBe(true);
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it("inscrit le webhook avec le secret et les seuls clics", async () => {
    const fetch = reply(200, { ok: true, result: true });
    await createLiveTelegramApi({ ...options, fetch }).setWebhook({
      url: "https://scout.example/api/webhooks/telegram",
      secretToken: "s3cret",
      allowedUpdates: ["callback_query"],
    });
    expect(call(fetch)).toMatchObject({
      url: `https://tg.example/bot${TOKEN}/setWebhook`,
      body: { url: "https://scout.example/api/webhooks/telegram", secret_token: "s3cret", allowed_updates: ["callback_query"] },
    });
  });

  it("acquitte un clic", async () => {
    const fetch = reply(200, { ok: true, result: true });
    await createLiveTelegramApi({ ...options, fetch }).answerCallbackQuery("cbq-1", "C'est noté");
    expect(call(fetch).body).toEqual({ callback_query_id: "cbq-1", text: "C'est noté" });
  });
});
