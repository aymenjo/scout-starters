import { expect, test } from "vitest";
import { book, HOUR, MINUTE, submitForm } from "./support/cal";
import { inquiry } from "./support/db";
import { accepted, consultantMail, remindersStarted } from "./support/flows";
import { calActions, serverLog } from "./support/logs";
import { nthMail } from "./support/mailpit";

/**
 * P3-C7 : une réservation via le lien « Repêcher » (event caché « Rendez-vous
 * direct », sans questionnaire) est confirmée sans analyse et suit le
 * parcours normal : rappel, puis fiche avec les réponses et l'historique du
 * formulaire.
 */

test("rendez-vous direct d'un écarté → confirmé sans analyse, rappel, fiche avec l'historique du formulaire", async () => {
  const form = await submitForm("formBudget");
  await nthMail(form.email, 1);

  const sent = await book({ fixture: "direct", email: form.email, startIn: HOUR + MINUTE + 30_000 });
  const booking = await accepted(sent.uid);
  expect(await inquiry(booking.inquiry_id)).toMatchObject({
    source: "direct_link",
    status: "qualified",
    decided_by: "consultant",
    reason_code: null,
  });
  expect((await inquiry(booking.inquiry_id)).analysis).toMatchObject({ analyzer: "direct_link" });
  expect(calActions(sent.uid)).toEqual([expect.objectContaining({ msg: "cal.fake.confirm" })]);
  const analyzed = serverLog("triage.finished").find((entry) => entry.inquiryId === booking.inquiry_id);
  expect(analyzed).toMatchObject({ decision: "qualified" });

  await remindersStarted(sent.uid);
  const reminder = await nthMail(form.email, 2, 4 * MINUTE);
  expect(reminder.Subject).toContain("le lien de l'appel");

  const { mail } = await consultantMail(`brief:${booking.id}`, 4 * MINUTE);
  expect(mail.Text).toContain("Réponses du formulaire du");
  expect(mail.Text).toContain("Budget : Moins de 3 000 € HT");
  expect(mail.Text).toContain("Origine : lien « Repêcher »");
  expect(mail.Text).toContain("Décidé par : consultant");
  expect(mail.Text).toContain("— Historique —");
  expect(mail.Text).toContain("formulaire, écartée par le formulaire (budget insuffisant, règle)");
});
