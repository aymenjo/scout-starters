import { expect, test } from "vitest";
import { consultant } from "@/config/consultant";
import { book } from "./support/cal";
import { bookingWhere } from "./support/flows";
import { nthMail } from "./support/mailpit";

/** P1-C2 : en local, rejouer un payload Cal.com enregistré produit le bon email dans Mailpit. */
test("le rejeu d'une réservation non qualifiée dépose l'email de refus dans Mailpit", async () => {
  const sent = await book({ fixture: "budget" });
  expect(sent.json).toEqual({ status: "dispatched" });

  await bookingWhere(sent.uid, "refusée dans Cal.com", (row) => row.status === "rejected");
  const mail = await nthMail(sent.email, 1);
  expect(mail.Subject).toBe("Votre demande d'appel découverte");
  expect(mail.Text).toContain("je ne pense pas être la bonne personne");
  expect(mail.Text).toContain(consultant.freeResources[0]!.url);
});
