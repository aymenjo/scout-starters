import { beforeEach, describe, expect, it } from "vitest";
import { emailText, recordingStep, testConsultant } from "../../../test/support/fakes";
import { createWorld, type World } from "../../../test/support/world";
import { screenForm } from "./form";


/** Nouvelle adresse et nouvelle date pour une soumission. */
const as = (email: string, createdAt?: string) => (payload: Record<string, unknown>) => {
  const responses = payload.responses as Record<string, { value: unknown; response: unknown }>;
  responses.email = { value: email, response: email };
  if (createdAt) payload.createdAt = createdAt;
};

describe("formulaire de routage", () => {
  let w: World;
  beforeEach(() => {
    w = createWorld();
  });

  const cases = [
    ["formIndividual", "individual", "free_resources"],
    ["formSoloFreelancer", "solo_freelancer", "free_resources"],
    ["formCompanyTooLarge", "company_too_large", "free_resources"],
    ["formBudget", "budget_below_minimum", "free_resources"],
    ["formStartTooFar", "start_too_far", "come_back_later"],
    ["formStartUnknown", "start_unknown", "come_back_later"],
  ] as const;

  it.each(cases)("%s → écarté (%s) par la règle, un email bienveillant, sans appel à Claude", async (fixture, reasonCode, alternative) => {
    const { outcome, webhookEventId, steps } = await w.submitForm(fixture);
    expect(steps).toEqual(["screen", "inquiry-changed", "finish"]);
    expect(outcome).toMatchObject({ status: "screened", mode: "created", reasonCode });
    if (outcome.status !== "screened") return;

    expect(w.db.inquiry(outcome.inquiryId)).toMatchObject({
      source: "routing_form",
      status: "screened_out",
      decidedBy: "rule",
      reasonCode,
      alternative,
      isActive: false,
      webhookEventId,
      verdictSentAt: expect.any(String),
    });
    expect([...w.db.bookings.values()]).toHaveLength(0);
    expect(w.analyze).not.toHaveBeenCalled();
    expect(w.cal.actions()).toEqual([]);

    expect(w.db.emailsOfKind("screened_out")).toHaveLength(1);
    const text = emailText(w.mail.sent[0]);
    expect(text).not.toContain("créneau");
    if (alternative === "come_back_later") {
      expect(text).toContain("Revenez vers moi quand le projet sera mûr");
      expect(text).toContain(testConsultant.bookingUrl);
    } else {
      expect(text).toContain(testConsultant.freeResources[0]!.url);
    }
    expect(w.db.webhookEvents.get(webhookEventId)?.status).toBe("dispatched");
  });

  it("aucun cas évident ou seul « Qui décide » défavorable → rien d'enregistré, aucun email", async () => {
    for (const fixture of ["formNotEvident", "formDeciderOnly"] as const) {
      const { outcome, webhookEventId, steps } = await w.submitForm(fixture);
      expect(outcome).toEqual({ status: "not_evident" });
      expect(steps).toEqual(["screen", "finish"]);
      expect(w.db.webhookEvents.get(webhookEventId)?.status).toBe("dispatched");
    }
    expect([...w.db.inquiries.values()]).toHaveLength(0);
    expect(w.mail.sent).toHaveLength(0);
  });

  it("cas évident sans email → rien d'enregistré", async () => {
    const { outcome } = await w.submitForm("formBudget", as("pas-une-adresse"));
    expect(outcome).toEqual({ status: "no_email" });
    expect([...w.db.inquiries.values()]).toHaveLength(0);
  });

  it("rejeu de la même soumission → aucun nouvel écarté, aucun nouvel email", async () => {
    const first = await w.submitForm("formBudget");
    const webhookEventId = first.webhookEventId;
    // Même webhook retraité (nouvel essai d'Inngest).
    const recorded = recordingStep();
    const again = await screenForm({ webhookEventId }, { repo: w.db }, recorded.step);
    await w.drain(recorded.events);
    expect(again).toMatchObject({ status: "screened", mode: "existing" });
    expect(w.db.emailsOfKind("screened_out")).toHaveLength(1);
  });

  it("nouvelle soumission évidente du même prospect dans les 24 h → écarté réutilisé, pas de nouvel email ; après 24 h, nouvel écarté", async () => {
    const first = await w.submitForm("formBudget");
    w.db.advance(23 * 3_600_000);
    const second = await w.submitForm("formStartTooFar", as("NADIA.FAURE@example.com"));
    expect(second.outcome).toMatchObject({ status: "screened", mode: "reused" });
    if (first.outcome.status === "screened" && second.outcome.status === "screened") {
      expect(second.outcome.inquiryId).toBe(first.outcome.inquiryId);
    }
    expect(w.mail.sent).toHaveLength(1);

    w.db.advance(2 * 3_600_000);
    const third = await w.submitForm("formStartTooFar", as("nadia.faure@example.com"));
    expect(third.outcome).toMatchObject({ status: "screened", mode: "created" });
    expect(w.mail.sent).toHaveLength(2);
    expect(w.db.prospects.size).toBe(1);
  });

  it("sans consentement → écarté enregistré, email refusé par la passerelle", async () => {
    const { outcome } = await w.submitForm("formBudget", (payload) => {
      delete (payload.responses as Record<string, unknown>).consentement;
    });
    if (outcome.status !== "screened") throw new Error("écarté attendu");
    expect(w.db.inquiry(outcome.inquiryId)).toMatchObject({ consentAt: null, verdictSentAt: null });
    expect(w.db.emailsOfKind("screened_out")[0]).toMatchObject({ status: "refused", refusalReason: "no_consent" });
    expect(w.mail.sent).toHaveLength(0);
  });

  it("l'écarté ne remplace ni n'annule rien : la demande active et son rendez-vous restent intacts", async () => {
    const booked = await w.book("qualified");
    expect(w.db.inquiry(booked.inquiryId)).toMatchObject({ status: "qualified", isActive: true });
    const actionsBefore = w.cal.actions();

    const { outcome } = await w.submitForm("formBudget", as("claire.moreau@example.com"));
    expect(outcome).toMatchObject({ status: "screened", mode: "created" });
    expect(w.db.inquiry(booked.inquiryId)).toMatchObject({ status: "qualified", isActive: true, replacedById: null });
    expect(w.db.booking(booked.bookingId)).toMatchObject({ status: "accepted", closedReason: null });
    expect(w.cal.actions()).toEqual(actionsBefore);
  });

  it("une réservation qui suit un écarté est triée normalement, sans toucher l'écarté", async () => {
    const { outcome } = await w.submitForm("formBudget", as("claire.moreau@example.com"));
    if (outcome.status !== "screened") throw new Error("écarté attendu");
    const booked = await w.book("qualified");
    expect(w.db.inquiry(booked.inquiryId)).toMatchObject({ status: "qualified", isActive: true });
    expect(w.db.inquiry(outcome.inquiryId)).toMatchObject({ status: "screened_out", replacedById: null });
  });
});
