import { expect, test } from "vitest";
import { TELEGRAM_SECRET_HEADER } from "@/lib/telegram/webhook";
import { book } from "./support/cal";
import { bookingByUid, promptsOf } from "./support/db";
import { reviewPrompt, triaged } from "./support/flows";
import { APP_URL } from "./support/stack";
import { click } from "./support/telegram";

/** P2-C7 : un appel au webhook Telegram sans le bon secret est rejeté. */
test("un clic sans le bon secret est rejeté et ne tranche rien", async () => {
  const sent = await book({ fixture: "review" });
  const { booking } = await triaged(sent.uid);
  const prompt = await reviewPrompt(booking.id);

  expect(await click(prompt.id, "refused", { secret: "pas-le-bon-secret" })).toEqual({
    status: 401,
    json: { error: "secret invalide" },
  });
  const withoutHeader = await fetch(`${APP_URL}/api/webhooks/telegram`, { method: "POST", body: "{}" });
  expect(withoutHeader.status).toBe(401);
  // En-tête que Telegram renseigne avec le secret_token (insensible à la casse).
  expect(TELEGRAM_SECRET_HEADER.toLowerCase()).toBe("x-telegram-bot-api-secret-token");

  // Bon secret mais autre discussion : ignoré.
  expect((await click(prompt.id, "refused", { chatId: "999" })).json).toEqual({ status: "ignored" });

  const [review] = (await promptsOf(booking.id)).filter((row) => row.kind === "review");
  expect(review?.resolution).toBeNull();
  expect((await bookingByUid(sent.uid))?.status).toBe("pending");
});
