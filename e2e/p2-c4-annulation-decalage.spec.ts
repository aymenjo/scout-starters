import { expect, test } from "vitest";
import { book, cancel, DAY } from "./support/cal";
import { emailsOf, inquiry } from "./support/db";
import { accepted, bookingWhere, remindersStarted } from "./support/flows";
import { calActions } from "./support/logs";
import { inbox, nthMail } from "./support/mailpit";
import { holdsUntil } from "./support/wait";

/**
 * P2-C4 : après une annulation, aucun rappel ; après un décalage, les
 * rappels suivent le nouvel horaire, jamais en double. Le rappel de la
 * veille de la 1ʳᵉ réservation tomberait 90 s après sa création.
 */

const LEAD = 90_000;
const MARGIN = 30_000;

test.concurrent("annulée avant le rappel : aucun rappel", async () => {
  const sent = await book({ fixture: "qualified", startIn: DAY + LEAD });
  const booking = await remindersStarted(sent.uid);

  expect((await cancel(sent.uid, sent.email)).json).toEqual({ status: "dispatched" });
  await bookingWhere(sent.uid, "fermée par l'annulation", (row) => row.closed_reason === "cancelled");

  const { prospect_id: prospectId } = await inquiry(booking.inquiry_id);
  const wouldFire = new Date(sent.startAt.getTime() - DAY + MARGIN);
  await holdsUntil("aucun rappel après l'annulation", wouldFire, async () => {
    return (await emailsOf(prospectId)).length === 0 && (await inbox(sent.email)).length === 0;
  });
});

async function rescheduled(autoConfirmed: boolean) {
  const first = await book({ fixture: "qualified", startIn: DAY + LEAD });
  const original = await remindersStarted(first.uid);
  const decidedAt = (await inquiry(original.inquiry_id)).decided_at;

  const second = await book({
    fixture: "qualified",
    email: first.email,
    startIn: DAY + LEAD + 60_000,
    rescheduleOf: first.uid,
    autoConfirmed,
  });
  expect(second.json).toEqual({ status: "dispatched" });

  const old = await bookingWhere(first.uid, "fermée par le décalage", (row) => row.closed_reason === "rescheduled");
  expect(old.status).toBe("cancelled");
  const moved = await accepted(second.uid);
  expect(moved).toMatchObject({ inquiry_id: original.inquiry_id, rescheduled_from_id: original.id });
  await remindersStarted(second.uid);
  // Décalage reconfirmé sans nouvelle analyse : la décision n'a pas bougé.
  expect((await inquiry(original.inquiry_id)).decided_at).toBe(decidedAt);
  expect(calActions(second.uid).map((action) => action.msg)).toEqual(autoConfirmed ? [] : ["cal.fake.confirm"]);

  const reminder = await nthMail(first.email, 1, LEAD + 60_000 + MARGIN);
  expect(Date.now()).toBeGreaterThanOrEqual(second.startAt.getTime() - DAY);

  const { prospect_id: prospectId } = await inquiry(original.inquiry_id);
  await holdsUntil("un seul rappel, celui du nouvel horaire", new Date(Date.now() + 5_000), async () => {
    const emails = await emailsOf(prospectId);
    return (
      (await inbox(first.email)).length === 1 &&
      emails.length === 1 &&
      emails[0]!.idempotency_key === `reminder:day_before:${moved.id}`
    );
  });
  expect(reminder.Subject).toMatch(/^Rappel : /);
}

test.concurrent("décalage à confirmer : reconfirmé, un seul rappel au nouvel horaire", async () => {
  await rescheduled(false);
});

test.concurrent("décalage confirmé d'office : un seul rappel au nouvel horaire", async () => {
  await rescheduled(true);
});
