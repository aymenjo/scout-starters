import { expect, test } from "vitest";
import { book, type CalFixture } from "./support/cal";
import { inquiry } from "./support/db";
import { booking as recorded } from "./support/flows";
import { waitFor } from "./support/wait";

/** P1-C7 : verdict, raison, auteur et horodatages (reçue, décidée, verdict envoyé) enregistrés. */

async function traced(fixture: CalFixture) {
  const sent = await book({ fixture });
  const row = await recorded(sent.uid);
  const decided = await waitFor("verdict envoyé", async () => {
    const current = await inquiry(row.inquiry_id);
    return current.verdict_sent_at ? current : null;
  });
  const received = Date.parse(decided.received_at);
  const decidedAt = Date.parse(decided.decided_at ?? "");
  const verdictSent = Date.parse(decided.verdict_sent_at ?? "");
  expect(received).toBeLessThanOrEqual(decidedAt);
  expect(decidedAt).toBeLessThanOrEqual(verdictSent);
  expect(decided.reason?.trim()).toBeTruthy();
  return decided;
}

test.concurrent("demande qualifiée", async () => {
  expect(await traced("qualified")).toMatchObject({ status: "qualified", decided_by: "scout", reason_code: null });
});

test.concurrent("demande non qualifiée", async () => {
  expect(await traced("budget")).toMatchObject({
    status: "not_qualified",
    decided_by: "scout",
    reason_code: "budget_below_minimum",
  });
});
