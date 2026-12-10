import { expect, test } from "vitest";
import { book, DAY } from "./support/cal";
import { bookingByUid, emailsOf, inquiry, prospectByEmail, promptsOf } from "./support/db";
import { accepted, promptWhere, remindersStarted, reviewPrompt, triaged } from "./support/flows";
import { telegramSent } from "./support/logs";
import { inbox, nthMail, unsubscribeLink } from "./support/mailpit";
import { click } from "./support/telegram";
import { holdsUntil } from "./support/wait";

/**
 * P2-C6 : désinscription avec un rendez-vous prévu → envois planifiés
 * annulés, rendez-vous maintenu, consultant prévenu une fois sur Telegram.
 * Le lien vient de l'email d'attente d'un doute, accepté ensuite.
 */

const LEAD = 120_000;

test("désinscrit avant le rappel : aucun rappel, rendez-vous maintenu, consultant prévenu une fois", async () => {
  const sent = await book({ fixture: "review", startIn: DAY + LEAD });
  const { booking } = await triaged(sent.uid);
  const link = await unsubscribeLink(await nthMail(sent.email, 1));
  expect((await click((await reviewPrompt(booking.id)).id, "accepted")).json).toEqual({ status: "resolved" });
  await accepted(sent.uid);
  await remindersStarted(sent.uid);

  expect((await fetch(link)).status).toBe(200);
  expect((await prospectByEmail(sent.email))?.unsubscribed_at).not.toBeNull();
  const notice = await promptWhere(booking.id, "opt_out_notice", "consultant prévenu", (row) => row.message_id !== null);
  const message = telegramSent().find((entry) => entry.messageId === notice.message_id);
  expect(message?.text).toContain("ne veut plus être contacté");
  expect(message?.text).toContain("maintenu");

  expect((await fetch(link)).status).toBe(200);
  const { prospect_id: prospectId } = await inquiry(booking.inquiry_id);
  const wouldFire = new Date(sent.startAt.getTime() - DAY + 30_000);
  await holdsUntil("aucun rappel, une seule annonce, rendez-vous maintenu", wouldFire, async () => {
    const [emails, prompts, current] = await Promise.all([emailsOf(prospectId), promptsOf(booking.id), bookingByUid(sent.uid)]);
    return (
      emails.every((row) => row.kind === "review_pending") &&
      (await inbox(sent.email)).length === 1 &&
      prompts.filter((row) => row.kind === "opt_out_notice").length === 1 &&
      current?.status === "accepted" &&
      current.closed_reason === null
    );
  });
});
