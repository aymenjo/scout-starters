import { describe, expect, it } from "vitest";
import type { ReasonCode } from "@/lib/domain/types";
import { alternativeFor, decide, type Analysis } from "./decision";

const base: Analysis = {
  verdict: "qualified",
  reasonCode: null,
  reason: "Besoin clair d'automatisation, dans le périmètre.",
  summary: "Automatiser la saisie des bons de commande.",
};

describe("alternativeFor", () => {
  it("démarrage lointain ou inconnu → revenir plus tard ; sinon ressources gratuites", () => {
    expect(alternativeFor("start_too_far")).toBe("come_back_later");
    expect(alternativeFor("start_unknown")).toBe("come_back_later");
    const others: ReasonCode[] = [
      "budget_below_minimum",
      "individual",
      "solo_freelancer",
      "company_too_large",
      "out_of_scope",
      "unclear_need",
      "other",
    ];
    for (const code of others) expect(alternativeFor(code)).toBe("free_resources");
  });
});

describe("decide", () => {
  it("qualifié → confirmé par Scout", () => {
    expect(decide(base)).toEqual({
      status: "qualified",
      decidedBy: "scout",
      reasonCode: null,
      reason: base.reason,
      summary: base.summary,
      alternative: null,
    });
  });

  it("non qualifié → refusé par Scout avec l'alternative du motif", () => {
    expect(decide({ ...base, verdict: "not_qualified", reasonCode: "start_too_far" })).toMatchObject({
      status: "not_qualified",
      decidedBy: "scout",
      reasonCode: "start_too_far",
      alternative: "come_back_later",
    });
    expect(decide({ ...base, verdict: "not_qualified", reasonCode: "budget_below_minimum" })).toMatchObject({
      status: "not_qualified",
      alternative: "free_resources",
    });
  });

  it("doute → soumis au consultant, jamais refusé ; « Refuser » reprendrait le motif proposé", () => {
    const decision = decide({ ...base, verdict: "review", reasonCode: "start_unknown", reason: "Démarrage flou." });
    expect(decision).toEqual({
      status: "in_review",
      decidedBy: null,
      reasonCode: "start_unknown",
      reason: "Doute : Démarrage flou.",
      summary: base.summary,
      alternative: "come_back_later",
    });
  });

  it("doute sans motif proposé → ressources gratuites en cas de refus", () => {
    expect(decide({ ...base, verdict: "review", reasonCode: null })).toMatchObject({
      status: "in_review",
      reasonCode: null,
      alternative: "free_resources",
    });
  });

  it("non qualifié sans motif → traité comme un doute", () => {
    expect(decide({ ...base, verdict: "not_qualified", reasonCode: null })).toMatchObject({
      status: "in_review",
      decidedBy: null,
    });
  });

  it("échec d'analyse → soumis au consultant, même si un verdict négatif traîne", () => {
    const decision = decide({ ...base, verdict: "not_qualified", reasonCode: "other", error: "timeout" });
    expect(decision).toMatchObject({ status: "in_review", decidedBy: null });
    expect(decision.reason).toBe("Analyse impossible (timeout).");
  });

  it("invariant : un doute ou un échec n'est jamais refusé automatiquement", () => {
    const cases: Analysis[] = [
      { ...base, verdict: "review", reasonCode: "budget_below_minimum" },
      { ...base, verdict: "not_qualified", reasonCode: null },
      { ...base, verdict: "not_qualified", reasonCode: "out_of_scope", error: "JSON invalide" },
      { ...base, verdict: "qualified", error: "refus du modèle" },
    ];
    for (const analysis of cases) expect(decide(analysis).status).toBe("in_review");
  });

  it("synthèse vide → null", () => {
    expect(decide({ ...base, summary: "  " }).summary).toBeNull();
  });
});
