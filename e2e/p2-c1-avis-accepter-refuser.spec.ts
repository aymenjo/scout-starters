import { expect, test } from "vitest";
import { declineReason } from "@/config/decline-reasons";
import { formatParisDateTime } from "@/lib/dates";
import { reviewCallbackData, resolutionLine } from "@/lib/telegram/messages";
import { book } from "./support/cal";
import { emailsOf, inquiry } from "./support/db";
import { bookingWhere, promptWhere, reviewPrompt, triaged } from "./support/flows";
import { calActions, telegramEdits, telegramSent } from "./support/logs";
import { inbox, nthMail, unsubscribeLink } from "./support/mailpit";
import { click } from "./support/telegram";

/**
 * P2-C1 : doute → email d'attente avec l'heure limite, puis notification
 * Telegram avec la demande et les boutons ; « Accepter » confirme dans
 * Cal.com ; « Refuser » refuse avec le motif bienveillant et envoie le
 * message avec l'alternative ; le message Telegram est mis à jour ; un
 * second clic est sans effet.
 */

async function doubtNotified() {
  const sent = await book({ fixture: "review" });
  const { booking, inquiry: inReview } = await triaged(sent.uid);
  expect(inReview).toMatchObject({ status: "in_review", decided_by: null });

  const prompt = await reviewPrompt(booking.id);
  const pending = await nthMail(sent.email, 1);
  expect(pending.Subject).toMatch(/^Votre demande d'appel découverte : réponse d'ici le /);
  expect(pending.Text).toContain(`au plus tard le ${formatParisDateTime(new Date(prompt.due_at!))} (heure de Paris)`);
  expect(pending.Text).not.toMatch(/doute/i);
  await unsubscribeLink(pending);

  const message = telegramSent().find((entry) => entry.messageId === prompt.message_id);
  expect(message?.buttons).toEqual([
    `✅ Accepter → ${reviewCallbackData("accepted", prompt.id)}`,
    `❌ Refuser → ${reviewCallbackData("refused", prompt.id)}`,
  ]);
  expect(message?.text).toContain("Sarah Petit");
  expect(message?.text).toContain("On aimerait faire quelque chose avec l'IA");
  return { sent, booking, prompt };
}

test.concurrent("« Accepter » confirme dans Cal.com, met à jour le message ; un second clic est sans effet", async () => {
  const { sent, booking, prompt } = await doubtNotified();

  const callbackId = crypto.randomUUID();
  expect((await click(prompt.id, "accepted", { callbackId })).json).toEqual({ status: "resolved" });
  await bookingWhere(sent.uid, "acceptée dans Cal.com", (row) => row.status === "accepted");
  expect(await inquiry(booking.inquiry_id)).toMatchObject({ status: "qualified", decided_by: "consultant" });
  await promptWhere(booking.id, "review", "message mis à jour", (row) => row.message_synced_at !== null);
  expect(telegramEdits(prompt.message_id!).at(-1)?.text).toContain(resolutionLine("accepted"));

  expect((await click(prompt.id, "refused")).json).toEqual({ status: "already_resolved" });
  expect((await click(prompt.id, "accepted", { callbackId })).json).toEqual({ status: "duplicate" });
  expect(calActions(sent.uid).map((action) => action.msg)).toEqual(["cal.fake.confirm"]);
  expect(await inquiry(booking.inquiry_id)).toMatchObject({ status: "qualified", decided_by: "consultant" });
  expect(await inbox(sent.email)).toHaveLength(1);
});

test.concurrent("« Refuser » refuse avec le motif bienveillant et envoie le message avec l'alternative", async () => {
  const { sent, booking, prompt } = await doubtNotified();

  expect((await click(prompt.id, "refused")).json).toEqual({ status: "resolved" });
  await bookingWhere(sent.uid, "refusée dans Cal.com", (row) => row.status === "rejected");
  expect(calActions(sent.uid)).toEqual([
    expect.objectContaining({ msg: "cal.fake.decline", reason: declineReason("free_resources") }),
  ]);
  expect(await inquiry(booking.inquiry_id)).toMatchObject({
    status: "not_qualified",
    decided_by: "consultant",
    reason_code: "unclear_need",
    alternative: "free_resources",
  });

  const refusal = await nthMail(sent.email, 2);
  expect(refusal.Subject).toBe("Votre demande d'appel découverte");
  expect(refusal.Text).toContain("je ne pense pas être la bonne personne");
  await promptWhere(booking.id, "review", "message mis à jour", (row) => row.message_synced_at !== null);
  expect(telegramEdits(prompt.message_id!).at(-1)?.text).toContain(resolutionLine("refused"));

  expect((await click(prompt.id, "accepted")).json).toEqual({ status: "already_resolved" });
  expect(calActions(sent.uid)).toHaveLength(1);
  const { prospect_id: prospectId } = await inquiry(booking.inquiry_id);
  expect((await emailsOf(prospectId)).map((row) => row.kind)).toEqual(["review_pending", "booking_declined"]);
});
