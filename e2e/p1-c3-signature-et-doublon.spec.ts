import { expect, test } from "vitest";
import { buildBooking, postCal } from "./support/cal";
import { bookingByUid, emailsOf, inquiry } from "./support/db";
import { bookingWhere } from "./support/flows";
import { calActions } from "./support/logs";
import { inbox, nthMail } from "./support/mailpit";
import { holdsUntil } from "./support/wait";

/** P1-C3 : signature invalide rejetée ; un webhook reçu deux fois ne produit qu'un traitement et un email. */

test.concurrent("un webhook à la signature invalide est rejeté sans rien enregistrer", async () => {
  const built = buildBooking({ fixture: "budget" });
  const response = await postCal(built.body, { badSignature: true });
  expect(response.status).toBe(401);
  expect(await bookingByUid(built.uid)).toBeNull();
  expect(await inbox(built.email)).toEqual([]);
});

test.concurrent("un webhook reçu deux fois ne produit qu'un traitement et un seul email", async () => {
  const built = buildBooking({ fixture: "budget" });
  expect((await postCal(built.body)).json).toEqual({ status: "dispatched" });
  expect((await postCal(built.body)).json).toEqual({ status: "duplicate" });

  const row = await bookingWhere(built.uid, "refusée dans Cal.com", (booking) => booking.status === "rejected");
  await nthMail(built.email, 1);
  const late = await postCal(built.body);
  expect(late.json).toEqual({ status: "duplicate" });

  const { prospect_id: prospectId } = await inquiry(row.inquiry_id);
  await holdsUntil("un seul refus Cal.com et un seul email", new Date(Date.now() + 5_000), async () => {
    const emails = await emailsOf(prospectId);
    return (
      calActions(built.uid).length === 1 && emails.length === 1 && (await inbox(built.email)).length === 1
    );
  });
});
