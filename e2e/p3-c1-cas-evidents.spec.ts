import { expect, test } from "vitest";
import { consultant } from "@/config/consultant";
import { declineReason } from "@/config/decline-reasons";
import { book, postCal, submitForm } from "./support/cal";
import { emailsOf, inquiriesOf, inquiry, prospectByEmail, webhookEvent, type Inquiry } from "./support/db";
import { accepted, bookingWhere } from "./support/flows";
import { calActions } from "./support/logs";
import { inbox, links, nthMail } from "./support/mailpit";
import type { FormFixture } from "../test/fixtures/cal";
import { holdsUntil, waitFor } from "./support/wait";

/**
 * P3-C1 : pour chaque motif, un cas évident du formulaire est enregistré
 * écarté avec le bon motif et reçoit un seul email avec l'alternative ;
 * « Qui décide » n'écarte jamais ; une soumission non évidente ne crée pas
 * d'écarté. Les mêmes règles s'appliquent aux réservations (auteur `rule`).
 */

/** Attend l'écarté du prospect. */
async function screenedOf(email: string): Promise<Inquiry> {
  return waitFor(`écarté enregistré pour ${email}`, async () => {
    const prospect = await prospectByEmail(email);
    if (!prospect) return null;
    return (await inquiriesOf(prospect.id)).find((row) => row.status === "screened_out") ?? null;
  });
}

const motifs: Array<[FormFixture, string, "free_resources" | "come_back_later"]> = [
  ["formIndividual", "individual", "free_resources"],
  ["formSoloFreelancer", "solo_freelancer", "free_resources"],
  ["formCompanyTooLarge", "company_too_large", "free_resources"],
  ["formBudget", "budget_below_minimum", "free_resources"],
  ["formStartTooFar", "start_too_far", "come_back_later"],
  ["formStartUnknown", "start_unknown", "come_back_later"],
];

test.concurrent.each(motifs)("%s → écarté (%s), un seul email avec l'alternative, rejeu sans doublon", async (fixture, reasonCode, alternative) => {
  const sent = await submitForm(fixture);
  expect(sent.json).toEqual({ status: "dispatched" });

  const screened = await screenedOf(sent.email);
  expect(screened).toMatchObject({
    source: "routing_form",
    status: "screened_out",
    decided_by: "rule",
    reason_code: reasonCode,
    alternative,
    is_active: false,
  });
  const mail = await nthMail(sent.email, 1);
  expect(mail.Text).not.toContain("créneau");
  if (alternative === "come_back_later") {
    expect(mail.Text).toContain("Revenez vers moi quand le projet sera mûr");
    expect(links(mail)).toContain(consultant.bookingUrl);
  } else {
    expect(links(mail)).toContain(consultant.freeResources[0]!.url);
    expect(mail.Text.toLowerCase()).not.toContain("budget");
  }
  await waitFor("verdict daté", async () => (await inquiry(screened.id)).verdict_sent_at !== null);

  // Même soumission reçue deux fois : un seul traitement.
  expect((await postCal(sent.body)).json).toEqual({ status: "duplicate" });
  await holdsUntil("un seul email d'écarté", new Date(Date.now() + 5_000), async () => {
    return (await emailsOf(screened.prospect_id)).length === 1 && (await inbox(sent.email)).length === 1;
  });
});

test.concurrent.each(["formDeciderOnly", "formNotEvident"] as const)(
  "%s → aucun écarté, aucun email (« Qui décide » n'écarte jamais)",
  async (fixture) => {
    const sent = await submitForm(fixture);
    await waitFor("soumission traitée", async () => (await webhookEvent(sent.externalId))?.processed_at ?? null);
    expect(await prospectByEmail(sent.email)).toBeNull();
    expect(await inbox(sent.email)).toEqual([]);
  },
);

test.concurrent("nouvelle soumission évidente dans les 24 h → écarté réutilisé, pas de nouvel email", async () => {
  const first = await submitForm("formBudget");
  const screened = await screenedOf(first.email);
  await nthMail(first.email, 1);

  const second = await submitForm("formStartTooFar", { email: first.email });
  await waitFor("2ᵉ soumission traitée", async () => (await webhookEvent(second.externalId))?.processed_at ?? null);
  const all = await inquiriesOf(screened.prospect_id);
  expect(all.map((row) => row.id)).toEqual([screened.id]);
  await holdsUntil("un seul email", new Date(Date.now() + 5_000), async () => (await inbox(first.email)).length === 1);
});

test.concurrent("réservation évidente → refusée par la règle, sans Claude, refus dans Cal.com", async () => {
  const sent = await book({ fixture: "budget" });
  const row = await bookingWhere(sent.uid, "refusée dans Cal.com", (booking) => booking.status === "rejected");
  expect(await inquiry(row.inquiry_id)).toMatchObject({
    status: "not_qualified",
    decided_by: "rule",
    reason_code: "budget_below_minimum",
    reason: "Cas évident : Budget « Moins de 3 000 € HT ».",
  });
  expect((await inquiry(row.inquiry_id)).analysis).toMatchObject({ analyzer: "rules" });
  expect(calActions(sent.uid)).toEqual([
    expect.objectContaining({ msg: "cal.fake.decline", reason: declineReason("free_resources") }),
  ]);
});

test.concurrent("un écarté du formulaire ne touche pas le rendez-vous à venir du même prospect", async () => {
  const booked = await book({ fixture: "qualified" });
  const confirmed = await accepted(booked.uid);
  const before = calActions(booked.uid).length;

  const sent = await submitForm("formBudget", { email: booked.email });
  const screened = await screenedOf(sent.email);
  expect(screened.prospect_id).toBe((await inquiry(confirmed.inquiry_id)).prospect_id);

  await holdsUntil("rendez-vous intact", new Date(Date.now() + 5_000), async () => {
    const active = await inquiry(confirmed.inquiry_id);
    const current = await bookingWhere(booked.uid, "toujours acceptée", () => true);
    return (
      active.is_active &&
      active.status === "qualified" &&
      current.status === "accepted" &&
      current.closed_reason === null &&
      calActions(booked.uid).length === before
    );
  });
});
