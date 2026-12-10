import { expect, test } from "vitest";
import { book, DAY } from "./support/cal";
import { inquiry } from "./support/db";
import { accepted, promptWhere, reviewPrompt, triaged } from "./support/flows";
import { telegramSent } from "./support/logs";
import { nthMail } from "./support/mailpit";
import { clickAttendance } from "./support/telegram";

/**
 * P3-C5 : un prospect marqué absent qui réserve de nouveau passe en doute
 * (avis demandé, mention de l'absence) au lieu d'être confirmé ; s'il
 * réserve par le lien « Repêcher » (event direct), il est confirmé sans
 * analyse.
 */

test("absent puis nouvelle réservation → doute avec la mention ; puis rendez-vous direct → confirmé", async () => {
  const first = await book({ fixture: "qualified", startIn: 40_000, durationMs: 60_000 });
  const missed = await accepted(first.uid);
  const prompt = await promptWhere(missed.id, "attendance", "question posée", (row) => row.message_id !== null, 3 * 60_000);
  expect((await clickAttendance(prompt.id, "absent")).json).toEqual({ status: "recorded" });
  await nthMail(first.email, 1);

  // Même besoin, qualifié par l'analyse : l'absence le fait passer en doute.
  const again = await book({ fixture: "qualified", email: first.email, startIn: 3 * DAY });
  const { booking, inquiry: decided } = await triaged(again.uid);
  expect(decided).toMatchObject({ status: "in_review", decided_by: null, alternative: "free_resources" });
  expect(decided.reason).toMatch(/^Doute : absent au rendez-vous du .+ ; sinon qualifié/);
  expect(decided.analysis).toMatchObject({ lastAbsentAt: first.startAt.toISOString() });
  const review = await reviewPrompt(booking.id);
  expect(telegramSent().find((m) => m.messageId === review.message_id)?.text).toContain("absent au rendez-vous du");

  // Lien « Repêcher » : le consultant a choisi de le revoir, pas d'analyse ni de doute.
  const direct = await book({ fixture: "direct", email: first.email, startIn: 4 * DAY });
  const confirmed = await accepted(direct.uid);
  expect(await inquiry(confirmed.inquiry_id)).toMatchObject({
    source: "direct_link",
    status: "qualified",
    decided_by: "consultant",
  });
});
