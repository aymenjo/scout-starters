import { getEnv } from "@/lib/env";
import { inngest } from "@/lib/inngest/client";
import { telegramSetup } from "@/lib/inngest/events";
import { getTelegramApi, type TelegramApi } from "@/lib/telegram/api";

/** URL du webhook Telegram de Scout. */
export function telegramWebhookUrl(appUrl: string): string {
  return `${appUrl}/api/webhooks/telegram`;
}

/** Inscrit le webhook : URL de Scout, secret, et seulement les clics. */
export async function registerTelegramWebhook(
  telegram: Pick<TelegramApi, "setWebhook">,
  env: { APP_URL: string; TELEGRAM_WEBHOOK_SECRET?: string },
): Promise<{ url: string }> {
  if (!env.TELEGRAM_WEBHOOK_SECRET) throw new Error("TELEGRAM_WEBHOOK_SECRET manquant");
  const url = telegramWebhookUrl(env.APP_URL);
  await telegram.setWebhook({ url, secretToken: env.TELEGRAM_WEBHOOK_SECRET, allowedUpdates: ["callback_query"] });
  return { url };
}

/**
 * Inscription du webhook Telegram (scout/telegram.setup), déclenchée à la
 * main depuis le tableau de bord Inngest après la saisie des secrets dans
 * Vercel : aucun secret ne quitte Vercel.
 */
export const telegramSetupFunction = inngest.createFunction(
  { id: "telegram-setup", name: "Inscription du webhook Telegram", triggers: [telegramSetup], retries: 2 },
  async ({ step }) => step.run("set-webhook", () => registerTelegramWebhook(getTelegramApi(), getEnv())),
);
