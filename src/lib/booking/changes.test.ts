import { NonRetriableError } from "inngest";
import { beforeEach, describe, expect, it } from "vitest";
import { replacedCancelReason } from "@/config/decline-reasons";
import { eventsNamed } from "../../../test/support/fakes";
import { createWorld, slot, type World } from "../../../test/support/world";
import { UnknownBookingError } from "./changes";

describe("annulations, décalages et remplacements", () => {
  let w: World;
  beforeEach(() => {
    w = createWorld();
  });

  it("annulation par le prospect d'un rendez-vous confirmé → fermée, rappels et minuteurs arrêtés", async () => {
    const booking = await w.book("qualified");
    expect(w.db.booking(booking.bookingId)).toMatchObject({ status: "accepted", remindersStartedAt: expect.any(String) });

    const outcome = await w.change("cancelled");
    expect(outcome).toEqual({ change: "cancelled", inquiryId: booking.inquiryId, newlyClosed: true });
    expect(w.db.booking(booking.bookingId)).toMatchObject({ status: "cancelled", closedReason: "cancelled" });
    expect(eventsNamed(w.events, "scout/booking.closed")).toEqual([
      expect.objectContaining({ data: { bookingId: booking.bookingId, inquiryId: booking.inquiryId } }),
    ]);
    // Scout n'agit pas dans Cal.com : c'est déjà fait.
    expect(w.cal.actions()).toEqual(["confirm:fx-qualified-0001"]);
  });

  it("annulation reçue avant la réservation → erreur réessayable, puis appliquée", async () => {
    const early = w.webhook("cancelled");
    await expect(w.applyChange(early.id)).rejects.toBeInstanceOf(UnknownBookingError);
    await expect(w.applyChange(early.id)).rejects.not.toBeInstanceOf(NonRetriableError);

    const booking = await w.book("qualified");
    await w.applyChange(early.id);
    expect(w.db.booking(booking.bookingId).closedReason).toBe("cancelled");
  });

  it("décalage confirmé d'office → même demande, nouvelle réservation, rappels sur le nouvel horaire, un seul de chaque", async () => {
    const booking = await w.book("qualified");
    const outcome = await w.change("rescheduled");
    expect(outcome).toMatchObject({ change: "rescheduled", inquiryId: booking.inquiryId, mode: "rescheduled" });

    const moved = w.db.bookingByUid("fx-qualified-0001-r1");
    expect(moved).toMatchObject({ inquiryId: booking.inquiryId, status: "accepted", startAt: "2027-01-14T13:00:00.000Z" });
    expect(w.db.booking(booking.bookingId)).toMatchObject({ closedReason: "rescheduled" });
    expect(w.analyze).toHaveBeenCalledTimes(1);

    const reminders = eventsNamed(w.events, "scout/booking.confirmed");
    expect(reminders.map((e) => e.data.bookingId)).toEqual([booking.bookingId, moved.id]);
    expect(eventsNamed(w.events, "scout/booking.closed").map((e) => e.data.bookingId)).toEqual([booking.bookingId]);
    // Rien de plus à faire dans Cal.com : le décalage est déjà confirmé.
    expect(w.cal.actions()).toEqual(["confirm:fx-qualified-0001"]);

    // Webhook rejoué : rien de nouveau.
    await w.change("rescheduled");
    expect(eventsNamed(w.events, "scout/booking.confirmed")).toHaveLength(2);
  });

  it("décalage reçu avant la réservation d'origine → erreur réessayable", async () => {
    const early = w.webhook("rescheduled");
    await expect(w.applyChange(early.id)).rejects.toBeInstanceOf(UnknownBookingError);
  });

  it("décalage à confirmer (BOOKING_REQUESTED) d'un rendez-vous confirmé → reconfirmé sans nouvelle analyse", async () => {
    const booking = await w.book("review", (p) => {
      p.responses = { ...(p.responses as object), besoin: { value: "[qualifie] Automatiser la facturation." } };
    });
    const moved = await w.book("requestedReschedule");
    expect(moved).toMatchObject({ mode: "rescheduled", inquiryId: booking.inquiryId, decision: null });
    expect(w.analyze).toHaveBeenCalledTimes(1);
    expect(w.cal.actions()).toEqual(["confirm:fx-review-0005", "confirm:fx-review-0005-r1"]);
    expect(eventsNamed(w.events, "scout/booking.confirmed").map((e) => e.data.bookingId)).toEqual([
      booking.bookingId,
      moved.bookingId,
    ]);
  });

  it("deuxième réservation du même prospect → la première est annulée (motif qui cite la nouvelle), une seule demande active", async () => {
    const first = await w.book("qualified");
    const second = await w.book("qualified", slot("fx-qualified-0002", "2027-01-19T09:00:00.000Z"));

    expect(w.cal.calls.find((c) => c.action === "cancel")).toEqual({
      action: "cancel",
      uid: "fx-qualified-0001",
      reason: replacedCancelReason(new Date("2027-01-19T09:00:00.000Z")),
    });
    expect(w.db.inquiry(first.inquiryId)).toMatchObject({ status: "replaced", isActive: false, replacedById: second.inquiryId });
    expect(w.db.booking(first.bookingId)).toMatchObject({ status: "cancelled", closedReason: "replaced" });
    expect([...w.db.inquiries.values()].filter((i) => i.isActive).map((i) => i.id)).toEqual([second.inquiryId]);
    expect(eventsNamed(w.events, "scout/booking.closed").map((e) => e.data.bookingId)).toEqual([first.bookingId]);

    // Écho de l'annulation faite par Scout : sans effet.
    const before = w.cal.calls.length;
    const echo = await w.change("cancelled");
    expect(echo).toMatchObject({ newlyClosed: false });
    expect(w.db.booking(first.bookingId).closedReason).toBe("replaced");
    expect(w.cal.calls).toHaveLength(before);
    expect(eventsNamed(w.events, "scout/booking.closed")).toHaveLength(1);
  });

  it("remplacement d'une demande en doute → l'avis est clos, sa réservation annulée", async () => {
    const first = await w.book("review");
    const review = w.db.reviewOf(first.bookingId)!;
    review.messageId = 700;

    await w.book("review", slot("fx-review-0006", "2027-01-20T09:00:00.000Z"));
    expect(w.db.prompt(review.id)).toMatchObject({ resolution: "cancelled", messageSyncedAt: expect.any(String) });
    expect(w.telegram.edits.at(-1)).toMatchObject({ messageId: 700 });
    expect(w.cal.actions()).toContain("cancel:fx-review-0005");
  });

  it("déclencheur inattendu → erreur non réessayable", async () => {
    const event = w.db.addWebhookEvent({ triggerEvent: "FORM_SUBMITTED", payload: {} }, "FORM_SUBMITTED");
    await expect(w.applyChange(event)).rejects.toBeInstanceOf(NonRetriableError);
  });
});
