import { expect, test } from "vitest";
import { book, HOUR, MINUTE } from "./support/cal";
import { briefOf } from "./support/db";
import { accepted, bookingWhere, consultantMail, promptWhere } from "./support/flows";
import { telegramSent } from "./support/logs";
import { waitFor } from "./support/wait";

/**
 * P3-C2 : fiche reçue au moins 55 min avant chaque rendez-vous confirmé,
 * lisible sur téléphone, avec toutes ses rubriques ; site absent ou
 * injoignable → fiche sans la partie entreprise, sans retard ; annonce
 * Telegram envoyée. Rendez-vous à 1 h 01 min 30 s : préparée tout de suite
 * (début − 3 h est passé), envoyée à début − 1 h, soit 90 s plus tard.
 */

const START_IN = HOUR + MINUTE + 30_000;
/** Envoi attendu à début − 1 h ; au plus tard à début − 55 min. */
const LATEST_BEFORE_START = 55 * MINUTE;

async function briefFor(site: string | null | undefined) {
  const sent = await book({
    fixture: "qualified",
    startIn: START_IN,
    ...(site !== undefined ? { responses: { site } } : {}),
  });
  const booking = await accepted(sent.uid);
  await bookingWhere(sent.uid, "suivi lancé", (row) => row.followup_started_at !== null);
  const prepared = await waitFor("fiche préparée", () => briefOf(booking.id));

  const { row, mail } = await consultantMail(`brief:${booking.id}`, 4 * MINUTE);
  expect(Date.parse(row.sent_at!)).toBeLessThanOrEqual(sent.startAt.getTime() - LATEST_BEFORE_START);
  expect(Date.parse(row.sent_at!)).toBeGreaterThanOrEqual(sent.startAt.getTime() - HOUR - 5_000);
  expect(row).toMatchObject({ recipient: "consultant", prospect_id: null, booking_id: booking.id, kind: "consultant_brief" });
  return { sent, booking, prepared, mail };
}

test.concurrent("fiche complète 1 h avant, lisible sur téléphone, annoncée sur Telegram", async () => {
  const { booking, prepared, mail } = await briefFor(undefined);
  expect(prepared.company_notes).not.toBeNull();

  for (const section of ["En une ligne", "Questions à poser", "Contact", "Ses réponses", "Verdict", "L'entreprise"]) {
    expect(mail.Text).toContain(`— ${section} —`);
  }
  expect(mail.Subject).toMatch(/^Fiche : Claire Moreau \(Atelier Moreau\), /);
  expect(mail.HTML).toContain('name="viewport" content="width=device-width, initial-scale=1"');
  expect(mail.HTML).toContain("max-width:600px");
  expect(mail.Text).not.toContain("Ne plus être contacté");

  const notice = await promptWhere(booking.id, "brief_notice", "annonce envoyée", (row) => row.message_id !== null);
  const message = telegramSent().find((m) => m.messageId === notice.message_id);
  expect(message?.text).toContain("Claire Moreau (Atelier Moreau)");
  expect(message?.text).toContain("1. ");
  expect(message?.text).toContain("Fiche complète dans ta boîte mail.");
  expect(message?.buttons).toEqual([]);
});

test.concurrent.each([
  ["sans site", null],
  ["site injoignable", "https://site-injoignable.example"],
] as const)("%s → fiche sans la partie entreprise, au même moment", async (_label, site) => {
  const { prepared, mail } = await briefFor(site);
  expect(prepared.company_notes).toBeNull();
  expect(mail.Text).not.toContain("— L'entreprise —");
  expect(mail.Text).toContain("— Questions à poser —");
});
