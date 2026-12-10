import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { book, submitForm } from "./support/cal";
import { inquiry } from "./support/db";
import { consultantMail, reviewPrompt, triaged } from "./support/flows";
import { nthMail, unsubscribeLink } from "./support/mailpit";
import { requestRecap } from "./support/recap";
import { click } from "./support/telegram";
import { waitFor } from "./support/wait";

/**
 * P3-C6 : le récap liste les écartés (formulaire et refus de Scout) avec
 * motif et lien « Repêcher » (mailto et lien brut), sauf les refus du
 * consultant, les désinscrits et les prospects revenus depuis ; il donne les
 * chiffres de la semaine, et part même si la semaine est vide. Déclenché ici
 * par scout/recap.requested sur la fenêtre du test.
 */

test("écartés listés avec « Repêcher », exclusions, chiffres", async () => {
  const from = new Date().toISOString();

  // Listés : écarté par le formulaire (règle) et refus de Scout.
  const form = await submitForm("formBudget");
  await nthMail(form.email, 1);
  const refused = await book({ fixture: "outOfScope" });
  await nthMail(refused.email, 1);

  // Refus du consultant.
  const doubt = await book({ fixture: "review" });
  const { booking } = await triaged(doubt.uid);
  expect((await click((await reviewPrompt(booking.id)).id, "refused")).json).toEqual({ status: "resolved" });
  await waitFor("refus du consultant", async () => (await inquiry(booking.inquiry_id)).status === "not_qualified");

  // Refus de Scout, puis désinscription.
  const unsubscribed = await book({ fixture: "outOfScope" });
  expect((await fetch(await unsubscribeLink(await nthMail(unsubscribed.email, 1)))).status).toBe(200);

  // Écarté par le formulaire, puis revenu avec une réservation.
  const back = await submitForm("formStartTooFar");
  await nthMail(back.email, 1);
  const rebooked = await book({ fixture: "qualified", email: back.email });
  await triaged(rebooked.uid);

  const requestId = randomUUID();
  await requestRecap({ requestId, from, to: new Date().toISOString() });
  const { mail } = await consultantMail(`recap:manual:${requestId}`);

  for (const label of ["Demandes", "Qualifiés", "Écartés", "Avis demandés", "Présence", "Délai de verdict"]) {
    expect(mail.Text).toContain(`${label} : `);
  }
  // D'autres tests écrivent dans la même fenêtre : l'ordre des auteurs peut varier.
  for (const author of ["par la règle", "par Scout", "par le consultant"]) {
    expect(mail.Text).toMatch(new RegExp(`Écartés : \\d+ \\(.*${author}`));
  }
  expect(mail.Text).toContain(`Repêcher (mailto:${form.email}?subject=`);
  expect(mail.Text).toContain(`email=${encodeURIComponent(form.email)}`);
  expect(mail.Text).toContain("budget insuffisant");
  expect(mail.Text).toContain(`Repêcher (mailto:${refused.email}?subject=`);
  expect(mail.Text).toContain("hors périmètre");
  expect(mail.HTML).toContain(`href="mailto:${form.email}?subject=`);
  for (const excluded of [doubt.email, unsubscribed.email, back.email]) expect(mail.Text).not.toContain(excluded);
});

test("semaine vide → récap envoyé quand même", async () => {
  const requestId = randomUUID();
  await requestRecap({ requestId, from: "2020-01-05T23:00:00Z", to: "2020-01-12T23:00:00Z" });
  const { mail } = await consultantMail(`recap:manual:${requestId}`);
  expect(mail.Subject).toBe("Récap Scout : semaine du lundi 6 janvier au dimanche 12 janvier");
  expect(mail.Text).toContain("Demandes : 0");
  expect(mail.Text).toContain("Aucun écarté à revoir cette semaine.");
});
