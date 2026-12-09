import { expect, test } from "vitest";
import { consultant } from "@/config/consultant";
import { declineReason } from "@/config/decline-reasons";
import { book } from "./support/cal";
import { inquiry } from "./support/db";
import { bookingWhere } from "./support/flows";
import { calActions } from "./support/logs";
import { links, nthMail } from "./support/mailpit";

/**
 * P1-C5 : non qualifiée → refusée dans Cal.com (créneau libéré), avec le
 * motif bienveillant, et email avec l'alternative correspondant au motif.
 */

async function declined(fixture: "startTooFar" | "budget") {
  const sent = await book({ fixture });
  const row = await bookingWhere(sent.uid, "refusée dans Cal.com", (booking) => booking.status === "rejected");
  expect(row.closed_reason).toBe("declined");
  return { sent, row, decided: await inquiry(row.inquiry_id), mail: await nthMail(sent.email, 1) };
}

test.concurrent("démarrage lointain : « revenez quand le projet sera mûr », avec le lien de réservation", async () => {
  const { sent, decided, mail } = await declined("startTooFar");
  expect(decided).toMatchObject({ status: "not_qualified", reason_code: "start_too_far", alternative: "come_back_later" });
  expect(calActions(sent.uid)).toEqual([
    expect.objectContaining({ msg: "cal.fake.decline", reason: declineReason("come_back_later") }),
  ]);
  expect(mail.Text).toContain("Revenez vers moi quand le projet sera mûr");
  expect(links(mail)).toContain(consultant.bookingUrl);
});

test.concurrent("budget insuffisant : les ressources gratuites, sans le motif interne", async () => {
  const { sent, decided, mail } = await declined("budget");
  expect(decided).toMatchObject({ status: "not_qualified", reason_code: "budget_below_minimum", alternative: "free_resources" });
  expect(calActions(sent.uid)).toEqual([
    expect.objectContaining({ msg: "cal.fake.decline", reason: declineReason("free_resources") }),
  ]);
  expect(links(mail)).toContain(consultant.freeResources[0]!.url);
  expect(mail.Text.toLowerCase()).not.toContain("budget");
});
