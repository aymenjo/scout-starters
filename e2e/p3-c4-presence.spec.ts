import { expect, test } from "vitest";
import { book } from "./support/cal";
import { emailsOf, inquiry, prospectByEmail } from "./support/db";
import { accepted, promptWhere, reviewPrompt, triaged } from "./support/flows";
import { serverLog, telegramEdits, telegramSent } from "./support/logs";
import { inbox, nthMail, unsubscribeLink } from "./support/mailpit";
import { click, clickAttendance } from "./support/telegram";
import { holdsUntil, waitFor } from "./support/wait";

/**
 * P3-C4 : à la fin du rendez-vous (créneau de 60 s), trois boutons sur
 * Telegram ; le premier clic est définitif (second clic : « Déjà traité ») ;
 * « Absent » envoie exactement un email pour reprogrammer, « Présent » aucun ;
 * la question est posée même si le prospect s'est désinscrit, et l'email
 * est alors refusé par la passerelle.
 */

const SLOT = 60_000;
const ASK_TIMEOUT = 3 * 60_000;

/** Question de présence posée, au plus tôt à la fin du rendez-vous. */
async function asked(bookingId: string, endAt: Date) {
  const prompt = await promptWhere(bookingId, "attendance", "question posée", (row) => row.message_id !== null, ASK_TIMEOUT);
  expect(Date.parse(prompt.created_at)).toBeGreaterThanOrEqual(endAt.getTime() - 1_000);
  const message = telegramSent().find((m) => m.messageId === prompt.message_id);
  expect(message?.buttons).toEqual([
    `🚫 Absent → at:a:${prompt.id}`,
    `✅ Présent – pertinent → at:p:${prompt.id}`,
    `➖ Présent – pas pertinent → at:n:${prompt.id}`,
  ]);
  return prompt;
}

function answered(callbackId: string): string | undefined {
  return serverLog("telegram.fake.answer").find((entry) => entry.callbackQueryId === callbackId)?.text as string | undefined;
}

test.concurrent("Absent → un seul email pour reprogrammer ; second clic « Déjà traité »", async () => {
  const sent = await book({ fixture: "qualified", startIn: 40_000, durationMs: SLOT });
  const booking = await accepted(sent.uid);
  const prompt = await asked(booking.id, new Date(sent.startAt.getTime() + SLOT));

  expect((await clickAttendance(prompt.id, "absent", { callbackId: `abs-${prompt.id}` })).json).toEqual({ status: "recorded" });
  expect(answered(`abs-${prompt.id}`)).toBe("C'est noté");
  const mail = await nthMail(sent.email, 1);
  expect(mail.Text).toContain("Choisir un nouveau créneau");
  await waitFor("message mis à jour", async () => telegramEdits(prompt.message_id!).at(-1)?.text.includes("Email envoyé") ?? false);
  expect(telegramEdits(prompt.message_id!).at(-1)?.text).toContain("<b>Absent</b>");

  expect((await clickAttendance(prompt.id, "relevant", { callbackId: `again-${prompt.id}` })).json).toEqual({
    status: "already_recorded",
  });
  expect(answered(`again-${prompt.id}`)).toBe("Déjà traité");

  const { prospect_id: prospectId } = await inquiry(booking.inquiry_id);
  await holdsUntil("un seul email « Absent »", new Date(Date.now() + 5_000), async () => {
    const emails = await emailsOf(prospectId);
    return (await inbox(sent.email)).length === 1 && emails.length === 1 && emails[0]!.idempotency_key === `no_show:${booking.id}`;
  });
});

test.concurrent("Présent → aucun email, message mis à jour", async () => {
  const sent = await book({ fixture: "qualified", startIn: 40_000, durationMs: SLOT });
  const booking = await accepted(sent.uid);
  const prompt = await asked(booking.id, new Date(sent.startAt.getTime() + SLOT));

  expect((await clickAttendance(prompt.id, "relevant")).json).toEqual({ status: "recorded" });
  await waitFor("message mis à jour", async () => telegramEdits(prompt.message_id!).at(-1)?.text.includes("Présent – pertinent") ?? false);
  const { prospect_id: prospectId } = await inquiry(booking.inquiry_id);
  await holdsUntil("aucun email", new Date(Date.now() + 5_000), async () => {
    return (await emailsOf(prospectId)).length === 0 && (await inbox(sent.email)).length === 0;
  });
});

test.concurrent("prospect désinscrit → question posée quand même, email « Absent » refusé", async () => {
  const sent = await book({ fixture: "review", startIn: 75_000, durationMs: SLOT });
  const { booking } = await triaged(sent.uid);
  const link = await unsubscribeLink(await nthMail(sent.email, 1));
  // Créneau proche : l'échéance du doute peut déjà être passée (confirmé par défaut).
  const review = await click((await reviewPrompt(booking.id)).id, "accepted");
  expect(["resolved", "already_resolved"]).toContain(review.json.status);
  await accepted(sent.uid);
  expect((await fetch(link)).status).toBe(200);
  expect((await prospectByEmail(sent.email))?.unsubscribed_at).not.toBeNull();

  const prompt = await asked(booking.id, new Date(sent.startAt.getTime() + SLOT));
  expect((await clickAttendance(prompt.id, "absent")).json).toEqual({ status: "recorded" });
  await waitFor("message mis à jour", async () => telegramEdits(prompt.message_id!).at(-1)?.text.includes("ne veut plus être contacté") ?? false);

  const { prospect_id: prospectId } = await inquiry(booking.inquiry_id);
  const noShow = (await emailsOf(prospectId)).find((row) => row.kind === "no_show");
  expect(noShow).toMatchObject({ status: "refused", refusal_reason: "unsubscribed" });
  expect(await inbox(sent.email)).toHaveLength(1);
});
