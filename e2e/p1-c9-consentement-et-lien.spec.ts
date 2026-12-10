import { expect, test } from "vitest";
import { book } from "./support/cal";
import { emailsOf, inquiry } from "./support/db";
import { bookingWhere } from "./support/flows";
import { inbox, nthMail, unsubscribeLink } from "./support/mailpit";
import { waitFor } from "./support/wait";

/**
 * P1-C9 : aucun email sans consentement enregistré ; les emails portent le
 * lien « ne plus être contacté » et l'en-tête List-Unsubscribe. (Les autres
 * fichiers vérifient le lien sur l'email d'attente et les rappels.)
 */

test.concurrent("sans consentement, le refus Cal.com part mais aucun email", async () => {
  const sent = await book({
    fixture: "noConsent",
    need: "[non-qualifie:budget_below_minimum] Une petite automatisation entre la boutique et la comptabilité.",
  });
  const row = await bookingWhere(sent.uid, "refusée dans Cal.com", (booking) => booking.status === "rejected");
  const decided = await inquiry(row.inquiry_id);
  expect(decided.consent_at).toBeNull();

  const [email] = await waitFor("email de refus traité par la passerelle", async () => {
    const emails = await emailsOf(decided.prospect_id);
    return emails.length > 0 && emails.every((row) => row.status !== "pending") ? emails : null;
  });
  expect(email).toMatchObject({ kind: "booking_declined", status: "refused", refusal_reason: "no_consent" });
  expect(await inbox(sent.email)).toEqual([]);
});

test.concurrent("l'email de refus porte le lien de désinscription et List-Unsubscribe", async () => {
  const sent = await book({ fixture: "budget" });
  const mail = await nthMail(sent.email, 1);
  expect(await unsubscribeLink(mail)).toMatch(/^http:\/\/localhost:3000\/api\/desinscription\?t=/);
});
