import { beforeEach, describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/lib/domain/schedule";
import { emailText, recordingStep, testConsultant } from "../../../test/support/fakes";
import { createWorld, slot, type World } from "../../../test/support/world";
import { runBookingBrief } from "./brief";
import { createFakeBriefGenerator } from "./generator/fake";

describe("fiche avant l'appel", () => {
  let w: World;
  beforeEach(() => {
    w = createWorld();
  });

  type Patch = (payload: Record<string, unknown>) => void;
  const responses = (payload: Record<string, unknown>) => payload.responses as Record<string, { value: unknown }>;

  /** Rendez-vous qualifié et confirmé, `ms` après l'horloge actuelle. */
  async function confirmedIn(ms: number, patch: Patch = () => {}, uid = "fx-fiche-0001", fixture: "qualified" | "direct" = "qualified") {
    const start = new Date(w.db.clock.getTime() + ms);
    start.setUTCSeconds(0, 0);
    const booking = await w.book(fixture, (payload) => {
      slot(uid, start.toISOString())(payload);
      patch(payload);
    });
    expect(w.db.booking(booking.bookingId).status).toBe("accepted");
    return { ...booking, startAt: start };
  }

  /** Le temps passe jusqu'au réveil ; `during` simule ce qui arrive pendant le sommeil. */
  function run(bookingId: string, during: (id: string) => Promise<unknown> | void = () => {}) {
    const recorded = recordingStep();
    const sleepUntil = recorded.step.sleepUntil;
    recorded.step.sleepUntil = async (id, at) => {
      await sleepUntil(id, at);
      w.db.setClock(at);
      await during(id);
    };
    const promise = runBookingBrief(
      { bookingId },
      {
        repo: w.db,
        generator: createFakeBriefGenerator(),
        gateway: w.mail.gateway,
        cal: w.cal,
        telegram: w.telegram,
        now: () => w.db.clock,
      },
      recorded.step,
    );
    return { promise, recorded };
  }

  const briefs = () => w.mail.sent.filter((email) => email.to === testConsultant.notificationEmail);

  it("la confirmation lance le suivi : scout/booking.followup, une fois", async () => {
    const { bookingId, inquiryId } = await confirmedIn(2 * DAY_MS);
    const followups = w.events.filter((event) => event.name === "scout/booking.followup");
    expect(followups).toEqual([{ name: "scout/booking.followup", data: { bookingId, inquiryId }, id: `followup:${bookingId}` }]);
  });

  it("préparée à début − 3 h, envoyée au consultant à début − 1 h avec toutes les rubriques, puis annoncée sur Telegram", async () => {
    const { bookingId, startAt, uid } = await confirmedIn(2 * DAY_MS);
    w.cal.meetingUrls.set(uid, "https://app.cal.com/video/fx-fiche");
    const { promise, recorded } = run(bookingId);

    expect(await promise).toEqual({ status: "done", results: ["prepared", "email:sent", "notice:sent"] });
    expect(recorded.sleeps.map((s) => s.at.getTime())).toEqual([startAt.getTime() - 3 * HOUR_MS, startAt.getTime() - HOUR_MS]);
    expect(w.db.briefs.get(bookingId)).toMatchObject({ generator: "fake", preparedAt: new Date(startAt.getTime() - 3 * HOUR_MS).toISOString() });

    const [email] = briefs();
    expect(email?.idempotencyKey).toBe(`brief:${bookingId}`);
    const text = emailText(email);
    expect(text).toContain("Fiche : Claire Moreau (Atelier Moreau)");
    for (const section of ["— En une ligne —", "— Questions à poser —", "— Contact —", "— Ses réponses —", "— Verdict —", "— L'entreprise —"]) {
      expect(text).toContain(section);
    }
    expect(text).toContain("Rejoindre l'appel : https://app.cal.com/video/fx-fiche");
    expect(text).toContain("Email : claire.moreau@example.com (mailto:claire.moreau@example.com)");
    expect(text).toContain("Décidé par : Scout");
    expect(text).not.toContain("— Historique —");
    expect(text).not.toContain("Ne plus être contacté");
    expect(w.db.emailsOfKind("consultant_brief")[0]).toMatchObject({ recipient: "consultant", prospectId: null, bookingId });

    const [notice] = w.telegram.sent;
    expect(notice?.text).toContain("Claire Moreau (Atelier Moreau)</b> à");
    expect(notice?.text).toContain("1. ");
    expect(notice?.text).toContain("Visio : https://app.cal.com/video/fx-fiche");
    expect(notice?.text).toContain("Fiche complète dans ta boîte mail.");
    expect(notice?.buttons).toBeUndefined();
  });

  it("sans site ou site injoignable → fiche sans la partie entreprise, au même moment", async () => {
    for (const [uid, site] of [["fx-sans-site", null], ["fx-injoignable", "https://site-injoignable.example"]] as const) {
      w = createWorld();
      const { bookingId, startAt } = await confirmedIn(2 * DAY_MS, (p) => {
        responses(p).site = { value: site };
      }, uid);
      const { promise, recorded } = run(bookingId);
      expect((await promise).status).toBe("done");
      expect(recorded.sleeps.at(-1)?.at.getTime()).toBe(startAt.getTime() - HOUR_MS);
      const text = emailText(briefs()[0]);
      expect(text).not.toContain("— L'entreprise —");
      expect(text).toContain("— Questions à poser —");
    }
  });

  it("génération en échec → la fiche part quand même, sans les parties manquantes", async () => {
    const { bookingId } = await confirmedIn(2 * DAY_MS, (p) => {
      responses(p).besoin = { value: "[qualifie] [fiche-echec] Automatiser la facturation." };
    });
    expect((await run(bookingId).promise).status).toBe("done");
    const text = emailText(briefs()[0]);
    expect(text).not.toContain("— En une ligne —");
    expect(text).not.toContain("— Questions à poser —");
    expect(text).toContain("— Ses réponses —");
    expect(w.db.briefs.get(bookingId)).toMatchObject({ error: "échec simulé", questions: [] });
  });

  it("confirmé tard → préparée et envoyée tout de suite", async () => {
    const { bookingId } = await confirmedIn(40 * MINUTE_MS);
    const { promise, recorded } = run(bookingId);
    expect((await promise).status).toBe("done");
    expect(recorded.sleeps).toEqual([]);
    expect(briefs()).toHaveLength(1);
  });

  it("annulé pendant l'attente → ni fiche envoyée ni annonce", async () => {
    const { bookingId, uid } = await confirmedIn(2 * DAY_MS);
    const { promise } = run(bookingId, async (id) => {
      if (id.startsWith("sleep-send")) await w.change("cancelled", (p) => (p.uid = uid));
    });
    expect(await promise).toEqual({ status: "stopped", results: ["prepared"] });
    expect(briefs()).toHaveLength(0);
    expect(w.telegram.sent).toHaveLength(0);
  });

  it("prospect désinscrit → la fiche part quand même (elle est pour le consultant)", async () => {
    const { bookingId, inquiryId } = await confirmedIn(2 * DAY_MS);
    await w.db.unsubscribeProspect(w.db.inquiry(inquiryId).prospectId);
    expect((await run(bookingId).promise).results).toContain("email:sent");
  });

  it("rejoué → ni email ni annonce en double", async () => {
    const { bookingId } = await confirmedIn(2 * DAY_MS);
    await run(bookingId).promise;
    w.db.setClock(new Date(w.db.clock.getTime() - 3 * HOUR_MS));
    expect((await run(bookingId).promise).results).toEqual(["prepared", "email:duplicate", "notice:already"]);
    expect(briefs()).toHaveLength(1);
    expect(w.telegram.sent).toHaveLength(1);
  });

  it("rendez-vous direct sans questionnaire → réponses du formulaire et historique", async () => {
    const form = await w.submitForm("formBudget", (payload) => {
      const r = payload.responses as Record<string, unknown>;
      r.email = { value: "lucas.bernard@example.com", response: "lucas.bernard@example.com" };
    });
    expect(form.outcome).toMatchObject({ status: "screened" });
    w.db.advance(HOUR_MS);

    const { bookingId } = await confirmedIn(2 * DAY_MS, () => {}, "fx-direct-fiche", "direct");
    expect(w.analyze).not.toHaveBeenCalled();
    await run(bookingId).promise;
    const text = emailText(briefs()[0]);
    expect(text).toContain("Réponses du formulaire du");
    expect(text).toContain("Budget : Moins de 3 000 € HT");
    expect(text).toContain("Origine : lien « Repêcher »");
    expect(text).toContain("Décidé par : consultant");
    expect(text).toContain("— Historique —");
    expect(text).toContain("formulaire, écartée par le formulaire (budget insuffisant, règle)");
  });
});
