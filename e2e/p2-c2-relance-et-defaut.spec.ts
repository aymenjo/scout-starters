import { expect, test } from "vitest";
import { resolutionLine } from "@/lib/telegram/messages";
import { book, HOUR } from "./support/cal";
import { inquiry } from "./support/db";
import { accepted, promptWhere, reviewPrompt, triaged } from "./support/flows";
import { calActions, telegramEdits, telegramSent } from "./support/logs";
import { REVIEW_RELAUNCH_MS, REVIEW_TIMEOUT_MS } from "./support/stack";

/**
 * P2-C2 : sans réponse, relance (si avant l'échéance), puis confirmation par
 * défaut à l'échéance. Durées de la suite : relance à 30 s, échéance à 90 s
 * (au lieu de 4 h et 24 h), échéance avancée à début − 2 h.
 */

async function confirmedByDefault(bookingId: string, inquiryId: string, uid: string) {
  const prompt = await promptWhere(
    bookingId,
    "review",
    "confirmé par défaut et message mis à jour",
    (row) => row.resolution === "default" && row.message_synced_at !== null,
    REVIEW_TIMEOUT_MS + 60_000,
  );
  expect(await inquiry(inquiryId)).toMatchObject({ status: "qualified", decided_by: "default" });
  await accepted(uid);
  expect(calActions(uid).map((action) => action.msg)).toEqual(["cal.fake.confirm"]);
  expect(telegramEdits(prompt.message_id!).at(-1)?.text).toContain(resolutionLine("default"));
  return prompt;
}

test.concurrent("relance en réponse au premier message, puis confirmation par défaut à l'échéance", async () => {
  const sent = await book({ fixture: "review" });
  const { booking } = await triaged(sent.uid);
  const prompt = await reviewPrompt(booking.id);
  expect(Date.parse(prompt.relaunch_at!)).toBeLessThan(Date.parse(prompt.due_at!));

  const relaunched = await promptWhere(
    booking.id,
    "review",
    "relance envoyée",
    (row) => row.relaunch_message_id !== null,
    REVIEW_RELAUNCH_MS + 30_000,
  );
  const relaunch = telegramSent().find((entry) => entry.messageId === relaunched.relaunch_message_id);
  expect(relaunch?.replyTo).toBe(prompt.message_id);
  expect(Date.now()).toBeLessThan(Date.parse(prompt.due_at!));

  const resolved = await confirmedByDefault(booking.id, booking.inquiry_id, sent.uid);
  expect(Date.parse(resolved.resolved_at!)).toBeGreaterThanOrEqual(Date.parse(prompt.due_at!));
  expect(telegramEdits(relaunched.relaunch_message_id!).length).toBeGreaterThan(0);
});

test.concurrent("pas de relance quand elle tomberait après l'échéance (rendez-vous proche)", async () => {
  // Échéance = début − 2 h ≈ dans 20 s, avant la relance (30 s).
  const sent = await book({ fixture: "review", startIn: 2 * HOUR + 20_000 });
  const { booking } = await triaged(sent.uid);
  const prompt = await reviewPrompt(booking.id);
  expect(prompt.relaunch_at).toBeNull();
  expect(Date.parse(prompt.due_at!)).toBe(Date.parse(booking.start_at) - 2 * HOUR);

  const resolved = await confirmedByDefault(booking.id, booking.inquiry_id, sent.uid);
  expect(resolved.relaunch_message_id).toBeNull();
  expect(telegramSent().filter((entry) => entry.replyTo === prompt.message_id)).toEqual([]);
});
