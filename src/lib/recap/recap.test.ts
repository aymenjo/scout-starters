import { NonRetriableError } from "inngest";
import { beforeEach, describe, expect, it } from "vitest";
import { DAY_MS, MINUTE_MS } from "@/lib/domain/schedule";
import { weeklyRecap, WEEKLY_RECAP_CRON } from "@/lib/inngest/functions/weekly-recap";
import { emailText, recordingStep, testConsultant } from "../../../test/support/fakes";
import { createWorld, type World } from "../../../test/support/world";
import { runWeeklyRecap, type RecapTrigger } from "./recap";

describe("récap de la semaine", () => {
  let w: World;
  beforeEach(() => {
    w = createWorld();
  });

  const run = (trigger: RecapTrigger) =>
    runWeeklyRecap(trigger, { repo: w.db, gateway: w.mail.gateway, consultant: testConsultant, now: () => w.db.clock }, recordingStep().step);
  const recaps = () => w.mail.sent.filter((email) => email.idempotencyKey.startsWith("recap:"));
  const email = (patch: (payload: Record<string, unknown>) => void, address: string) => (payload: Record<string, unknown>) => {
    patch(payload);
    (payload.attendees as Array<{ email: string }>)[0]!.email = address;
    (payload.responses as Record<string, { value: string }>).email!.value = address;
  };

  it("liste les écartés par la règle et par Scout ; ni refus du consultant, ni désinscrit, ni prospect revenu", async () => {
    const start = w.db.clock.toISOString();
    // Écarté par le formulaire (règle) et refus de Scout : listés.
    await w.submitForm("formBudget");
    w.db.advance(MINUTE_MS);
    await w.book("outOfScope");
    w.db.advance(MINUTE_MS);
    // Doute refusé par le consultant : pas listé.
    const review = await w.book("review");
    const prompt = [...w.db.prompts.values()].find((p) => p.kind === "review" && p.bookingId === review.bookingId)!;
    await w.db.resolveReview(prompt.id, "refused");
    await w.reconcile(review.inquiryId);
    w.db.advance(MINUTE_MS);
    // Écarté puis désinscrit : pas listé.
    const individual = await w.submitForm("formIndividual");
    if (individual.outcome.status !== "screened") throw new Error("formulaire non écarté");
    await w.db.unsubscribeProspect(w.db.inquiry(individual.outcome.inquiryId).prospectId);
    w.db.advance(MINUTE_MS);
    // Refusé par la règle, puis revenu avec une demande qualifiée : pas listé.
    await w.book("budget");
    w.db.advance(MINUTE_MS);
    await w.book("qualified", email((p) => (p.uid = "fx-revenu"), "ines.garnier@example.com"));
    w.db.advance(MINUTE_MS);
    await w.book("qualified");
    w.db.advance(MINUTE_MS);

    expect(await run({ kind: "manual", requestId: "demo-1", from: start, to: w.db.clock.toISOString() })).toMatchObject({
      status: "sent",
      key: "recap:manual:demo-1",
      listed: 2,
    });
    const [recap] = recaps();
    expect(recap?.to).toBe(testConsultant.notificationEmail);
    const text = emailText(recap);
    expect(text).toContain("Demandes : 7");
    expect(text).toContain("Qualifiés : 2");
    expect(text).toContain("Écartés : 5 (3 par la règle, 1 par Scout, 1 par le consultant)");
    expect(text).toContain("Avis demandés : 1");
    expect(text).toContain("Délai de verdict : médiane");
    expect(text).toContain("Nadia Faure (Atelier Faure), formulaire du");
    expect(text).toContain("budget insuffisant");
    expect(text).toContain("Repêcher (mailto:nadia.faure@example.com?subject=");
    expect(text).toContain("lien direct : https://cal.com/exemple/direct?name=Nadia+Faure&email=nadia.faure%40example.com");
    expect(text).toContain("Paul Renaud");
    expect(text).toContain("hors périmètre");
    for (const absent of ["sarah.petit", "Sarah Petit", "ines.garnier", "Inès Garnier"]) expect(text).not.toContain(absent);
    expect(text).not.toContain("Ne plus être contacté");
  });

  it("semaine vide → envoyé quand même", async () => {
    expect(
      (await run({ kind: "manual", requestId: "vide", from: "2020-01-05T23:00:00Z", to: "2020-01-12T23:00:00Z" })).status,
    ).toBe("sent");
    const text = emailText(recaps()[0]);
    expect(text).toContain("Demandes : 0");
    expect(text).toContain("Aucun écarté à revoir cette semaine.");
    expect(recaps()[0]?.subject).toBe("Récap Scout : semaine du lundi 6 janvier au dimanche 12 janvier");
  });

  it("lundi 8 h : la semaine écoulée, heure de Paris, une seule fois", async () => {
    const weekly: RecapTrigger = { kind: "weekly", firedAt: "2026-12-07T07:00:00.000Z" };
    expect(await run(weekly)).toMatchObject({
      status: "sent",
      key: "recap:week:2026-11-30",
      from: "2026-11-29T23:00:00.000Z",
      to: "2026-12-06T23:00:00.000Z",
    });
    expect((await run(weekly)).status).toBe("duplicate");
    expect(recaps()).toHaveLength(1);
  });

  it("à la main : une demande, un récap ; la même demande rejouée, aucun second ; 7 derniers jours par défaut", async () => {
    const first = await run({ kind: "manual", requestId: "a" });
    expect(first).toMatchObject({ status: "sent", to: w.db.clock.toISOString() });
    expect(Date.parse(first.to) - Date.parse(first.from)).toBe(7 * DAY_MS);
    expect((await run({ kind: "manual", requestId: "b" })).status).toBe("sent");
    expect((await run({ kind: "manual", requestId: "a" })).status).toBe("duplicate");
    expect(recaps()).toHaveLength(2);
  });

  it("fenêtre invalide → échec définitif", async () => {
    await expect(run({ kind: "manual", requestId: "x", from: "2026-12-07T00:00:00Z", to: "2026-12-01T00:00:00Z" })).rejects.toBeInstanceOf(
      NonRetriableError,
    );
  });

  it("déclencheurs : lundi 8 h heure de Paris, et scout/recap.requested", () => {
    expect(WEEKLY_RECAP_CRON).toBe("TZ=Europe/Paris 0 8 * * 1");
    expect(weeklyRecap.opts.triggers).toEqual([
      { cron: WEEKLY_RECAP_CRON },
      expect.objectContaining({ name: "scout/recap.requested" }),
    ]);
  });
});
