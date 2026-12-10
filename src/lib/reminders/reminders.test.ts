import { beforeEach, describe, expect, it } from "vitest";
import { CalApiError } from "@/lib/cal/api";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/lib/domain/schedule";
import { bookingReminders } from "@/lib/inngest/functions/booking-reminders";
import { emailText, recordingStep } from "../../../test/support/fakes";
import { createWorld, slot, type World } from "../../../test/support/world";
import { runBookingReminders } from "./reminders";

describe("rappels d'un rendez-vous", () => {
  let w: World;
  beforeEach(() => {
    w = createWorld();
  });

  /** Rendez-vous qualifié et confirmé, `ms` après l'horloge actuelle. */
  async function confirmedIn(ms: number, uid = "fx-rappel-0001") {
    const start = new Date(w.db.clock.getTime() + ms);
    start.setUTCSeconds(0, 0);
    const booking = await w.book("qualified", slot(uid, start.toISOString()));
    expect(w.db.booking(booking.bookingId).status).toBe("accepted");
    return { ...booking, startAt: start, prospectId: w.db.inquiry(booking.inquiryId).prospectId };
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
    const promise = runBookingReminders(
      { bookingId },
      { repo: w.db, gateway: w.mail.gateway, cal: w.cal, now: () => w.db.clock },
      recorded.step,
    );
    return { promise, recorded };
  }

  it("la veille avec « je décale » / « j'annule », puis 1 h avant avec le lien visio relu dans Cal.com", async () => {
    const { bookingId, startAt, uid } = await confirmedIn(5 * DAY_MS);
    w.cal.meetingUrls.set(uid, "https://app.cal.com/video/fx-rappel");
    const { promise, recorded } = run(bookingId);

    expect(await promise).toEqual({ status: "done", results: ["day_before:sent", "hour_before:sent"] });
    expect(recorded.sleeps.map((s) => s.at.getTime())).toEqual([startAt.getTime() - DAY_MS, startAt.getTime() - HOUR_MS]);

    const [dayBefore, hourBefore] = w.mail.sent;
    expect(dayBefore?.idempotencyKey).toBe(`reminder:day_before:${bookingId}`);
    expect(emailText(dayBefore)).toContain(`https://cal.com/reschedule/${uid}`);
    expect(emailText(dayBefore)).toContain(`https://cal.com/booking/${uid}?cancel=true`);
    expect(hourBefore?.idempotencyKey).toBe(`reminder:hour_before:${bookingId}`);
    expect(emailText(hourBefore)).toContain("Rejoindre l'appel : https://app.cal.com/video/fx-rappel");
    expect(w.db.booking(bookingId).meetingUrl).toBe("https://app.cal.com/video/fx-rappel");
  });

  it("rejoué → aucun rappel en double", async () => {
    const { bookingId } = await confirmedIn(5 * DAY_MS);
    await run(bookingId).promise;
    w.db.setClock(new Date(w.db.clock.getTime() - 25 * HOUR_MS));
    const again = await run(bookingId).promise;
    expect(again.results).toEqual(["day_before:duplicate", "hour_before:duplicate"]);
    expect(w.mail.sent).toHaveLength(2);
  });

  it("réservé moins de 24 h avant → seulement le rappel du jour", async () => {
    const { bookingId } = await confirmedIn(20 * HOUR_MS);
    expect((await run(bookingId).promise).results).toEqual(["hour_before:sent"]);
  });

  it("rendez-vous dans 62 min → seulement le rappel du jour, dans 2 min", async () => {
    const { bookingId, startAt } = await confirmedIn(62 * MINUTE_MS);
    const { promise, recorded } = run(bookingId);
    expect((await promise).results).toEqual(["hour_before:sent"]);
    expect(recorded.sleeps.map((s) => s.at)).toEqual([new Date(startAt.getTime() - HOUR_MS)]);
  });

  it("confirmation tardive (au-delà de début − 23 h) → rappel de la veille sauté", async () => {
    const { bookingId, startAt } = await confirmedIn(3 * DAY_MS);
    w.db.setClock(new Date(startAt.getTime() - 22 * HOUR_MS));
    expect((await run(bookingId).promise).results).toEqual(["hour_before:sent"]);
  });

  it("lien visio indisponible → l'email renvoie à l'invitation Cal.com", async () => {
    const { bookingId } = await confirmedIn(2 * HOUR_MS);
    w.cal.getBooking.mockRejectedValueOnce(new CalApiError("Cal.com injoignable", null));
    await run(bookingId).promise;
    expect(emailText(w.mail.sent[0])).toContain("Le lien de l'appel figure dans l'invitation envoyée par Cal.com.");
  });

  it("annulé pendant le sommeil → aucun rappel", async () => {
    const { bookingId, uid } = await confirmedIn(5 * DAY_MS);
    const { promise } = run(bookingId, async (id) => {
      if (id.startsWith("sleep-day_before")) await w.db.closeBooking(uid, "cancelled", "cancelled");
    });
    expect(await promise).toEqual({ status: "stopped", results: [] });
    expect(w.mail.sent).toHaveLength(0);
  });

  it("décalé après le rappel de la veille → plus rien sur l'ancien horaire", async () => {
    const { bookingId, uid } = await confirmedIn(5 * DAY_MS);
    const { promise } = run(bookingId, async (id) => {
      if (id.startsWith("sleep-hour_before")) {
        await w.change("rescheduled", (p) => {
          p.rescheduleUid = uid;
          p.uid = "fx-rappel-0001-r1";
        });
      }
    });
    expect(await promise).toEqual({ status: "stopped", results: ["day_before:sent"] });
    expect(w.db.booking(bookingId).closedReason).toBe("rescheduled");
  });

  it("annulé dans Cal.com sans que Scout le sache encore → pas de rappel du jour", async () => {
    const { bookingId, uid } = await confirmedIn(2 * HOUR_MS);
    w.cal.statuses.set(uid, "cancelled");
    expect(await run(bookingId).promise).toEqual({ status: "stopped", results: [] });
  });

  it("rendez-vous lointain → sommeil par tranches de 6 jours au plus", async () => {
    const { bookingId } = await confirmedIn(20 * DAY_MS);
    const { promise, recorded } = run(bookingId);
    await promise;
    const gaps = recorded.sleeps.map((s, i, all) => s.at.getTime() - (i === 0 ? 0 : all[i - 1]!.at.getTime()));
    expect(recorded.sleeps.length).toBeGreaterThan(3);
    expect(gaps.slice(1).every((gap) => gap <= 6 * DAY_MS)).toBe(true);
  });

  it("désinscription → rappels refusés par la passerelle ; et la fonction est annulée", async () => {
    const { bookingId, prospectId } = await confirmedIn(5 * DAY_MS);
    await w.db.unsubscribeProspect(prospectId);
    expect((await run(bookingId).promise).results).toEqual(["day_before:refused", "hour_before:refused"]);
    expect(w.mail.sent).toHaveLength(0);

    expect(bookingReminders.opts.cancelOn).toEqual([
      expect.objectContaining({ event: expect.objectContaining({ name: "scout/booking.closed" }), if: "async.data.bookingId == event.data.bookingId" }),
      expect.objectContaining({
        event: expect.objectContaining({ name: "scout/prospect.opted_out" }),
        if: "async.data.prospectId == event.data.prospectId",
      }),
    ]);
  });
});
