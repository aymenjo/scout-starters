import { expect, test } from "vitest";
import { book, cancel, HOUR, MINUTE } from "./support/cal";
import { briefOf, emailByKey, promptsOf } from "./support/db";
import { accepted, bookingWhere, consultantMail } from "./support/flows";
import { holdsUntil, waitFor } from "./support/wait";

/**
 * P3-C3 : rendez-vous annulé → aucune fiche envoyée ; décalé → seule la
 * nouvelle réservation reçoit une fiche. La fiche part à début − 1 h, soit
 * 90 s après la réservation.
 */

const START_IN = HOUR + MINUTE + 30_000;
const MARGIN = 30_000;

test.concurrent("annulé avant l'envoi → aucune fiche, aucune annonce", async () => {
  const sent = await book({ fixture: "qualified", startIn: START_IN });
  const booking = await accepted(sent.uid);
  await waitFor("fiche préparée", () => briefOf(booking.id));

  expect((await cancel(sent.uid, sent.email)).json).toEqual({ status: "dispatched" });
  await bookingWhere(sent.uid, "fermée par l'annulation", (row) => row.closed_reason === "cancelled");

  const wouldSend = new Date(sent.startAt.getTime() - HOUR + MARGIN);
  await holdsUntil("aucune fiche après l'annulation", wouldSend, async () => {
    const notices = (await promptsOf(booking.id)).filter((row) => row.kind === "brief_notice");
    return (await emailByKey(`brief:${booking.id}`)) === null && notices.length === 0;
  });
});

test.concurrent("décalé → seule la nouvelle réservation reçoit sa fiche", async () => {
  const first = await book({ fixture: "qualified", startIn: START_IN });
  const original = await accepted(first.uid);

  const second = await book({
    fixture: "qualified",
    email: first.email,
    startIn: START_IN + MINUTE,
    rescheduleOf: first.uid,
    autoConfirmed: true,
  });
  await bookingWhere(first.uid, "fermée par le décalage", (row) => row.closed_reason === "rescheduled");
  const moved = await accepted(second.uid);
  await bookingWhere(second.uid, "suivi lancé", (row) => row.followup_started_at !== null);

  const { row, mail } = await consultantMail(`brief:${moved.id}`, 5 * MINUTE);
  expect(Date.parse(row.sent_at!)).toBeGreaterThanOrEqual(second.startAt.getTime() - HOUR - 5_000);
  expect(mail.Subject).toMatch(/^Fiche : /);

  await holdsUntil("pas de fiche pour l'ancien horaire", new Date(Date.now() + 5_000), async () => {
    return (await emailByKey(`brief:${original.id}`)) === null;
  });
});
