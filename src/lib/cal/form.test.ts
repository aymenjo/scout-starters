import { describe, expect, it } from "vitest";
import { loadCalFixture } from "../../../test/fixtures/cal";
import { formIdOf, parseFormSubmitted } from "./form";
import { CalPayloadError } from "./payload";

const envelope = (payload: unknown) => ({ triggerEvent: "FORM_SUBMITTED", createdAt: "2026-11-23T10:00:00.000Z", payload });

describe("parseFormSubmitted", () => {
  it("lit la soumission de la fixture (choix { label, id })", () => {
    expect(parseFormSubmitted(loadCalFixture("formBudget"))).toEqual({
      formId: "fx-routing-form-0001",
      email: "nadia.faure@example.com",
      name: "Nadia Faure",
      company: "Atelier Faure",
      website: "https://atelier-faure.example.com",
      role: "Gérant",
      answers: {
        companySize: "11 à 50 personnes",
        budget: "Moins de 3 000 € HT",
        start: "Dans les 3 mois",
        decisionMaker: "Moi",
        need: "Automatiser le suivi des devis et des relances clients.",
      },
      consent: true,
      createdAt: "2026-11-23T10:00:00.000Z",
    });
  });

  it("tolérant : response texte, tableau de choix, puis value ; champs de la racine ignorés", () => {
    const submission = parseFormSubmitted(
      envelope({
        formId: 42,
        responses: {
          email: { value: "a@b.fr" },
          taille: { response: [{ label: "2 à 4 personnes", id: "x" }] },
          budget: { value: "Plus de 10 000 € HT", response: "Plus de 10 000 € HT" },
          demarrage: { value: { label: "Dès que possible" } },
          decideur: "Moi",
          consentement: { response: { label: "Oui", id: "o" } },
        },
        // Duplication à la racine (compatibilité Cal.com) : jamais lue.
        besoin: "à la racine",
        name: "Racine",
      }),
    );
    expect(submission).toMatchObject({
      formId: "42",
      email: "a@b.fr",
      name: null,
      consent: true,
      answers: {
        companySize: "2 à 4 personnes",
        budget: "Plus de 10 000 € HT",
        start: "Dès que possible",
        decisionMaker: "Moi",
        need: null,
      },
    });
  });

  it("sans email valide → email null (rien ne sera enregistré), sans consentement → false", () => {
    const submission = parseFormSubmitted(envelope({ responses: { email: { response: "pas-une-adresse" } } }));
    expect(submission).toMatchObject({ email: null, consent: false, formId: null });
  });

  it("payload illisible ou autre déclencheur → erreur définitive", () => {
    expect(() => parseFormSubmitted({})).toThrow(CalPayloadError);
    expect(() => parseFormSubmitted({ ...envelope({ responses: {} }), triggerEvent: "BOOKING_REQUESTED" })).toThrow(
      /déclencheur inattendu/,
    );
    expect(() => parseFormSubmitted(envelope({ formId: "f" }))).toThrow(/sans réponses/);
  });

  it("formIdOf", () => {
    expect(formIdOf({ formId: " f-1 " })).toBe("f-1");
    expect(formIdOf({ formId: 7 })).toBe("7");
    expect(formIdOf(null)).toBeNull();
  });
});
