import { expect, test } from "vitest";
import { book } from "./support/cal";
import { emailsOf, inquiry } from "./support/db";
import { accepted } from "./support/flows";
import { calActions } from "./support/logs";
import { inbox } from "./support/mailpit";

/**
 * P1-C4 : réservation qualifiée → confirmée dans Cal.com. Depuis la décision
 * du 2026-11-26 (phase 2, point 1), c'est Cal.com qui prévient le prospect :
 * Scout n'envoie aucun email.
 */
test("une réservation qualifiée est confirmée dans Cal.com, sans email de Scout", async () => {
  const sent = await book({ fixture: "qualified" });
  expect(sent.status).toBe(200);
  expect(sent.json).toEqual({ status: "dispatched" });

  const row = await accepted(sent.uid);
  expect(calActions(sent.uid).map((action) => action.msg)).toEqual(["cal.fake.confirm"]);

  const decided = await inquiry(row.inquiry_id);
  expect(decided).toMatchObject({ status: "qualified", decided_by: "scout", is_active: true });
  expect(decided.verdict_sent_at).not.toBeNull();

  expect(await emailsOf(decided.prospect_id)).toEqual([]);
  expect(await inbox(sent.email)).toEqual([]);
});
