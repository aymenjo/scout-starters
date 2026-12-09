import { describe, expect, it } from "vitest";
import { formatParisDate, formatParisDateTime, formatParisTime } from "./dates";

describe("dates en heure de Paris", () => {
  it("heure d'hiver : UTC+1", () => {
    expect(formatParisDateTime(new Date("2026-11-17T13:30:00Z"))).toBe("mardi 17 novembre à 14 h 30");
  });

  it("heure d'été : UTC+2", () => {
    expect(formatParisDateTime(new Date("2026-07-07T07:00:00Z"))).toBe("mardi 7 juillet à 9 h");
  });

  it("premier du mois : « 1er »", () => {
    expect(formatParisDate(new Date("2026-12-01T10:00:00Z"))).toBe("mardi 1er décembre");
    expect(formatParisDate(new Date("2026-12-11T10:00:00Z"))).toBe("vendredi 11 décembre");
  });

  it("change de jour quand l'heure UTC est la veille", () => {
    expect(formatParisDate(new Date("2026-12-31T23:30:00Z"))).toBe("vendredi 1er janvier");
    expect(formatParisTime(new Date("2026-12-31T23:30:00Z"))).toBe("0 h 30");
  });
});
