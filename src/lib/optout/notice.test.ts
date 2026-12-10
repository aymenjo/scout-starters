import { beforeEach, describe, expect, it } from "vitest";
import { DAY_MS } from "@/lib/domain/schedule";
import { recordingStep } from "../../../test/support/fakes";
import { createWorld, slot, type World } from "../../../test/support/world";
import { announceOptOut } from "./notice";

describe("annonce d'une désinscription", () => {
  let w: World;
  beforeEach(() => {
    w = createWorld();
  });

  const announce = (prospectId: string) =>
    announceOptOut({ prospectId }, { repo: w.db, telegram: w.telegram, now: () => w.db.clock }, recordingStep().step);

  it("rendez-vous prévu → maintenu, consultant prévenu une seule fois", async () => {
    const booking = await w.book("qualified");
    const { prospectId } = w.db.inquiry(booking.inquiryId);
    await w.db.unsubscribeProspect(prospectId);

    expect(await announce(prospectId)).toEqual({ notices: [`${booking.bookingId}:sent`] });
    expect(w.telegram.sent).toHaveLength(1);
    expect(w.telegram.sent[0]?.text).toContain("Claire Moreau (Atelier Moreau) ne veut plus être contacté");
    expect(w.telegram.sent[0]?.text).toContain("mardi 12 janvier à 10 h maintenu");
    expect(w.db.booking(booking.bookingId)).toMatchObject({ status: "accepted", closedReason: null });

    // Événement rejoué : aucune seconde annonce.
    expect(await announce(prospectId)).toEqual({ notices: [`${booking.bookingId}:already`] });
    expect(w.telegram.sent).toHaveLength(1);
  });

  it("rendez-vous passé ou annulé → aucune annonce", async () => {
    const past = await w.book("qualified", slot("fx-passe-0001", new Date(w.db.clock.getTime() + DAY_MS).toISOString()));
    w.db.advance(2 * DAY_MS);
    expect(await announce(w.db.inquiry(past.inquiryId).prospectId)).toEqual({ notices: [] });

    const cancelled = await w.book("budget");
    expect(await announce(w.db.inquiry(cancelled.inquiryId).prospectId)).toEqual({ notices: [] });
    expect(w.telegram.sent).toHaveLength(0);
  });

  it("prospect sans rendez-vous → rien", async () => {
    expect(await announce("00000000-0000-4000-8000-999999999999")).toEqual({ notices: [] });
  });
});
