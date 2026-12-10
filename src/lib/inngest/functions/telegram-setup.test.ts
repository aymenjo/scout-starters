import { describe, expect, it } from "vitest";
import { FakeTelegram } from "../../../../test/support/fakes";
import { registerTelegramWebhook } from "./telegram-setup";

describe("inscription du webhook Telegram", () => {
  it("URL de Scout, secret, seulement les clics", async () => {
    const telegram = new FakeTelegram();
    const result = await registerTelegramWebhook(telegram, {
      APP_URL: "https://scout.exemple.fr",
      TELEGRAM_WEBHOOK_SECRET: "s3cret",
    });
    expect(result).toEqual({ url: "https://scout.exemple.fr/api/webhooks/telegram" });
    expect(telegram.webhooks).toEqual([
      { url: "https://scout.exemple.fr/api/webhooks/telegram", secretToken: "s3cret", allowedUpdates: ["callback_query"] },
    ]);
  });

  it("refuse sans secret", async () => {
    await expect(registerTelegramWebhook(new FakeTelegram(), { APP_URL: "https://x" })).rejects.toThrow(/SECRET/);
  });
});
