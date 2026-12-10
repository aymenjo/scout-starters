import { describe, expect, it } from "vitest";
import { formatParisDate, formatParisDateTime, formatParisIsoDate, formatParisTime, parisWeekBounds } from "./dates";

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

describe("semaine écoulée, heure de Paris", () => {
  it("le lundi à 8 h : du lundi précédent 0 h au lundi 0 h (heure d'hiver)", () => {
    expect(parisWeekBounds(new Date("2026-12-07T07:00:00Z"))).toEqual({
      from: new Date("2026-11-29T23:00:00Z"),
      to: new Date("2026-12-06T23:00:00Z"),
      weekStart: "2026-11-30",
    });
  });

  it("dimanche 23 h 30 à Paris → la semaine d'avant ; lundi 0 h 30 → la semaine qui vient de finir", () => {
    expect(parisWeekBounds(new Date("2026-12-06T22:30:00Z"))).toMatchObject({ weekStart: "2026-11-23" });
    expect(parisWeekBounds(new Date("2026-12-06T23:30:00Z"))).toMatchObject({ weekStart: "2026-11-30" });
  });

  it("passage à l'heure d'hiver (dimanche 25 octobre 2026) dans la semaine : 7 jours et 1 h", () => {
    const { from, to, weekStart } = parisWeekBounds(new Date("2026-10-26T07:00:00Z"));
    expect(weekStart).toBe("2026-10-19");
    expect(from).toEqual(new Date("2026-10-18T22:00:00Z"));
    expect(to).toEqual(new Date("2026-10-25T23:00:00Z"));
  });

  it("passage à l'heure d'été (dimanche 28 mars 2027) dans la semaine : 7 jours moins 1 h", () => {
    const { from, to, weekStart } = parisWeekBounds(new Date("2027-03-29T06:00:00Z"));
    expect(weekStart).toBe("2027-03-22");
    expect(from).toEqual(new Date("2027-03-21T23:00:00Z"));
    expect(to).toEqual(new Date("2027-03-28T22:00:00Z"));
  });

  it("date du calendrier de Paris", () => {
    expect(formatParisIsoDate(new Date("2026-12-06T23:30:00Z"))).toBe("2026-12-07");
  });
});

