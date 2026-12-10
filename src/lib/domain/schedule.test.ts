import { describe, expect, it } from "vitest";
import {
  briefPlan,
  DAY_MS,
  HOUR_MS,
  isReminderTimely,
  MINUTE_MS,
  nextWake,
  reminderPlan,
  reviewDeadline,
  reviewRelaunch,
} from "./schedule";

const at = (iso: string) => new Date(iso);
const plus = (date: Date, ms: number) => new Date(date.getTime() + ms);

describe("échéance d'un doute", () => {
  const received = at("2026-11-23T10:00:00Z");

  it("réception + 24 h quand le rendez-vous est loin", () => {
    expect(reviewDeadline(received, at("2026-11-30T10:00:00Z"))).toEqual(at("2026-11-24T10:00:00Z"));
  });

  it("début − 2 h quand le rendez-vous est plus proche", () => {
    expect(reviewDeadline(received, at("2026-11-23T20:00:00Z"))).toEqual(at("2026-11-23T18:00:00Z"));
  });

  it("durées réglables (dev)", () => {
    const timings = { timeoutMs: 3 * MINUTE_MS, relaunchMs: MINUTE_MS };
    expect(reviewDeadline(received, at("2026-11-30T10:00:00Z"), timings)).toEqual(at("2026-11-23T10:03:00Z"));
  });
});

describe("relance d'un doute", () => {
  const notified = at("2026-11-23T10:00:00Z");

  it("à + 4 h si c'est avant l'échéance", () => {
    expect(reviewRelaunch(notified, at("2026-11-24T10:00:00Z"))).toEqual(at("2026-11-23T14:00:00Z"));
  });

  it("sautée si elle tomberait à l'échéance ou après", () => {
    expect(reviewRelaunch(notified, at("2026-11-23T14:00:00Z"))).toBeNull();
    expect(reviewRelaunch(notified, at("2026-11-23T13:00:00Z"))).toBeNull();
  });
});

describe("plan des rappels", () => {
  const start = at("2026-11-30T14:00:00Z");

  it("veille et jour même pour une réservation faite longtemps avant", () => {
    const booked = plus(start, -5 * DAY_MS);
    expect(reminderPlan(booked, start, booked)).toEqual({
      day_before: at("2026-11-29T14:00:00Z"),
      hour_before: at("2026-11-30T13:00:00Z"),
    });
  });

  it("pas de rappel de la veille si la réservation a été faite moins de 24 h avant", () => {
    const booked = plus(start, -20 * HOUR_MS);
    expect(reminderPlan(booked, start, booked)).toEqual({ day_before: null, hour_before: at("2026-11-30T13:00:00Z") });
  });

  it("rappel de la veille sauté après une confirmation tardive (au-delà de début − 23 h)", () => {
    const booked = plus(start, -3 * DAY_MS);
    const confirmedLate = plus(start, -22 * HOUR_MS);
    expect(reminderPlan(confirmedLate, start, booked).day_before).toBeNull();
    expect(reminderPlan(plus(start, -23 * HOUR_MS), start, booked).day_before).toEqual(at("2026-11-29T14:00:00Z"));
  });

  it("rappel du jour sauté après début − 30 min", () => {
    const booked = plus(start, -3 * DAY_MS);
    expect(reminderPlan(plus(start, -31 * MINUTE_MS), start, booked).hour_before).toEqual(at("2026-11-30T13:00:00Z"));
    expect(reminderPlan(plus(start, -29 * MINUTE_MS), start, booked).hour_before).toBeNull();
  });

  it("garde d'envoi : encore à l'heure ?", () => {
    expect(isReminderTimely("day_before", plus(start, -23 * HOUR_MS), start)).toBe(true);
    expect(isReminderTimely("day_before", plus(start, -22 * HOUR_MS), start)).toBe(false);
    expect(isReminderTimely("hour_before", plus(start, -HOUR_MS), start)).toBe(true);
    expect(isReminderTimely("hour_before", plus(start, -10 * MINUTE_MS), start)).toBe(false);
  });
});

describe("sommeil par tranches", () => {
  it("au plus 6 jours", () => {
    const now = at("2026-11-23T10:00:00Z");
    expect(nextWake(now, at("2026-11-25T10:00:00Z"))).toEqual(at("2026-11-25T10:00:00Z"));
    expect(nextWake(now, at("2027-01-23T10:00:00Z"))).toEqual(at("2026-11-29T10:00:00Z"));
  });
});

describe("fiche avant l'appel", () => {
  const start = at("2026-11-30T14:00:00Z");

  it("préparée à début − 3 h, envoyée à début − 1 h", () => {
    expect(briefPlan(at("2026-11-25T10:00:00Z"), start)).toEqual({
      prepareAt: at("2026-11-30T11:00:00Z"),
      sendAt: at("2026-11-30T13:00:00Z"),
    });
  });

  it("confirmé tard → préparée tout de suite, envoyée à début − 1 h, ou tout de suite", () => {
    expect(briefPlan(at("2026-11-30T12:00:00Z"), start)).toEqual({
      prepareAt: at("2026-11-30T12:00:00Z"),
      sendAt: at("2026-11-30T13:00:00Z"),
    });
    expect(briefPlan(at("2026-11-30T13:40:00Z"), start)).toEqual({
      prepareAt: at("2026-11-30T13:40:00Z"),
      sendAt: at("2026-11-30T13:40:00Z"),
    });
  });

  it("rendez-vous commencé → aucune fiche", () => {
    expect(briefPlan(start, start)).toBeNull();
    expect(briefPlan(plus(start, MINUTE_MS), start)).toBeNull();
  });
});

