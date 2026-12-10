import { describe, expect, it } from "vitest";
import { screeningOptions, screeningRules, SCREENING_PRIORITY } from "@/config/screening";
import type { Answers } from "@/lib/domain/types";
import { normalizeLabel, screen, unknownOptions } from "./screening";

const neutral: Answers = {
  companySize: "11 à 50 personnes",
  budget: "De 3 000 à 10 000 € HT",
  start: "Dans les 3 mois",
  decisionMaker: "Moi",
  need: "Automatiser la saisie des commandes.",
};
const answers = (patch: Partial<Answers>): Answers => ({ ...neutral, ...patch });

describe("cas évidents", () => {
  const cases: Array<[Partial<Answers>, string]> = [
    [{ companySize: "Particulier (pas d'entreprise)" }, "individual"],
    [{ companySize: "Indépendant (je travaille seul)" }, "solo_freelancer"],
    [{ companySize: "Plus de 50 personnes" }, "company_too_large"],
    [{ budget: "Moins de 3 000 € HT" }, "budget_below_minimum"],
    [{ start: "Dans plus de 6 mois" }, "start_too_far"],
    [{ start: "Je ne sais pas" }, "start_unknown"],
  ];
  it.each(cases)("%o → %s", (patch, reasonCode) => {
    expect(screen(answers(patch))).toMatchObject({ reasonCode });
  });

  it("réponses ordinaires → aucun cas évident", () => {
    expect(screen(neutral)).toBeNull();
    expect(screen({})).toBeNull();
  });

  it("zones grises laissées à Claude : budget inconnu, 2 à 4 personnes", () => {
    expect(screen(answers({ budget: "Je ne sais pas encore" }))).toBeNull();
    expect(screen(answers({ companySize: "2 à 4 personnes" }))).toBeNull();
  });

  it("« Qui décide » n'écarte jamais, quelle que soit la réponse", () => {
    for (const decisionMaker of screeningOptions.decisionMaker) expect(screen(answers({ decisionMaker }))).toBeNull();
    expect(Object.keys(screeningRules)).not.toContain("decisionMaker");
    expect(Object.keys(screeningRules)).not.toContain("need");
  });

  it("le besoin n'écarte jamais, même s'il reprend un libellé évident", () => {
    expect(screen(answers({ need: "Moins de 3 000 € HT" }))).toBeNull();
  });

  it("plusieurs critères → priorité des routes du formulaire, tous gardés pour l'audit", () => {
    const match = screen(answers({ companySize: "Plus de 50 personnes", budget: "Moins de 3 000 € HT", start: "Je ne sais pas" }));
    expect(match).toMatchObject({ reasonCode: "company_too_large", question: "companySize", label: "Plus de 50 personnes" });
    expect(match?.matched.map((m) => m.reasonCode)).toEqual(["company_too_large", "budget_below_minimum", "start_unknown"]);
    expect(screen(answers({ budget: "Moins de 3 000 € HT", start: "Dans plus de 6 mois" }))?.reasonCode).toBe(
      "budget_below_minimum",
    );
  });

  it("la priorité couvre chaque motif d'une règle", () => {
    const reasons = Object.values(screeningRules).flatMap((rules) => Object.values(rules));
    expect([...new Set(reasons)].sort()).toEqual([...SCREENING_PRIORITY].sort());
  });

  it("casse, espaces insécables et apostrophes typographiques ignorés", () => {
    expect(screen(answers({ budget: "moins de 3 000 € ht" }))?.reasonCode).toBe("budget_below_minimum");
    expect(screen(answers({ companySize: "  PARTICULIER (pas d’entreprise) " }))?.reasonCode).toBe("individual");
    expect(normalizeLabel("Quelqu’un  d'autre")).toBe("quelqu'un d'autre");
  });
});

describe("options inconnues", () => {
  it("signale une réponse hors des options (libellés modifiés dans Cal.com), sans l'écarter", () => {
    const drifted = answers({ budget: "Moins de 2 500 € HT", companySize: "De 10 à 50 personnes" });
    expect(screen(drifted)).toBeNull();
    expect(unknownOptions(drifted)).toEqual([
      { question: "companySize", value: "De 10 à 50 personnes" },
      { question: "budget", value: "Moins de 2 500 € HT" },
    ]);
  });

  it("rien à signaler pour des options connues ou absentes", () => {
    expect(unknownOptions(neutral)).toEqual([]);
    expect(unknownOptions({ ...neutral, budget: null })).toEqual([]);
  });
});
