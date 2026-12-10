import { describe, expect, it } from "vitest";
import { consultant, consultantPlaceholders } from "./consultant";
import { findPlaceholders } from "./placeholders";

describe("détection des placeholders", () => {
  it("liste les chemins qui contiennent le marqueur, y compris dans les tableaux", () => {
    expect(
      findPlaceholders({ a: "ok", b: "x A_REMPLACER y", c: [{ d: "A_REMPLACER" }, { d: "ok" }], e: 3 }, "cfg"),
    ).toEqual(["cfg.b", "cfg.c[0].d"]);
  });

  it("ne signale rien pour une config remplie", () => {
    const filled = {
      ...consultant,
      name: "Camille Martin",
      title: "Fondatrice, Agence Exemple",
      email: "camille@exemple.fr",
      website: "https://exemple.fr",
      bookingUrl: "https://cal.com/exemple",
      freeResources: [{ title: "Guide", url: "https://exemple.fr/guide" }],
    };
    expect(consultantPlaceholders(filled)).toEqual([]);
  });

  it("la config commitée est complète", () => {
    expect(consultantPlaceholders()).toEqual([]);
  });
});
