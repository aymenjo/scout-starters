import { expect, test } from "vitest";
import { book } from "./support/cal";
import { emailsOf, prospectByEmail } from "./support/db";
import { bookingWhere } from "./support/flows";
import { inbox, nthMail, unsubscribeLink } from "./support/mailpit";
import { waitFor } from "./support/wait";

/**
 * P1-C10 : après un clic sur le lien « ne plus être contacté » ou sur le
 * bouton natif du client mail, plus aucun email n'est envoyé à ce prospect.
 */

async function unsubscribedThenRebooks(click: (link: string) => Promise<Response>, expectedBody: string) {
  const first = await book({ fixture: "budget" });
  const link = await unsubscribeLink(await nthMail(first.email, 1));

  const response = await click(link);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain(expectedBody);
  const prospect = await prospectByEmail(first.email);
  expect(prospect?.unsubscribed_at).not.toBeNull();

  const second = await book({ fixture: "budget", email: first.email });
  await bookingWhere(second.uid, "refusée dans Cal.com", (row) => row.status === "rejected");
  const emails = await waitFor("second refus traité par la passerelle", async () => {
    const rows = await emailsOf(prospect!.id);
    return rows.length === 2 && rows.every((row) => row.status !== "pending") ? rows : null;
  });
  expect(emails[1]).toMatchObject({ kind: "booking_declined", status: "refused", refusal_reason: "unsubscribed" });
  expect(await inbox(first.email)).toHaveLength(1);
}

test.concurrent("bouton natif du client mail (List-Unsubscribe-Post)", async () => {
  await unsubscribedThenRebooks(
    (link) =>
      fetch(link, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      }),
    "C'est noté",
  );
});

test.concurrent("lien dans le corps de l'email", async () => {
  await unsubscribedThenRebooks((link) => fetch(link), "C&#39;est noté");
});
