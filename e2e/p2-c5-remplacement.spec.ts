import { expect, test } from "vitest";
import { replacedCancelReason } from "@/config/decline-reasons";
import { book, DAY } from "./support/cal";
import { emailsOf, inquiriesOf, inquiry } from "./support/db";
import { accepted, bookingWhere, remindersStarted } from "./support/flows";
import { calActions } from "./support/logs";
import { inbox } from "./support/mailpit";
import { holdsUntil } from "./support/wait";

/**
 * P2-C5 : une 2ᵉ réservation du même prospect annule la 1ʳᵉ dans Cal.com et
 * tous ses envois planifiés ; une seule demande active.
 */

const LEAD = 90_000;

test("la 2ᵉ réservation remplace la 1ʳᵉ : annulée dans Cal.com, plus de rappel, une seule demande active", async () => {
  const first = await book({ fixture: "qualified", startIn: DAY + LEAD });
  const original = await remindersStarted(first.uid);

  const second = await book({ fixture: "qualified", email: first.email, startIn: 3 * DAY });
  const replacement = await accepted(second.uid);

  const old = await bookingWhere(first.uid, "annulée car remplacée", (row) => row.status === "cancelled");
  expect(old.closed_reason).toBe("replaced");
  expect(calActions(first.uid)).toEqual([
    expect.objectContaining({ msg: "cal.fake.confirm" }),
    expect.objectContaining({ msg: "cal.fake.cancel", reason: replacedCancelReason(second.startAt) }),
  ]);

  const previous = await inquiry(original.inquiry_id);
  expect(previous).toMatchObject({ is_active: false, replaced_by_id: replacement.inquiry_id, status: "replaced" });
  const active = (await inquiriesOf(previous.prospect_id)).filter((row) => row.is_active);
  expect(active.map((row) => row.id)).toEqual([replacement.inquiry_id]);

  const wouldFire = new Date(first.startAt.getTime() - DAY + 30_000);
  await holdsUntil("aucun rappel pour la réservation remplacée", wouldFire, async () => {
    return (await emailsOf(previous.prospect_id)).length === 0 && (await inbox(first.email)).length === 0;
  });
});
