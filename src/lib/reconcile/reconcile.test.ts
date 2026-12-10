import { NonRetriableError } from "inngest";
import { beforeEach, describe, expect, it } from "vitest";
import { declineReason, replacedCancelReason } from "@/config/decline-reasons";
import { parseBookingRequested, toIngestInput } from "@/lib/cal/payload";
import { decide, type Analysis } from "@/lib/domain/decision";
import { DEFAULT_REVIEW_TIMINGS, HOUR_MS } from "@/lib/domain/schedule";
import { TelegramApiError } from "@/lib/telegram/api";
import { loadCalFixture, type calFixtures } from "../../../test/fixtures/cal";
import { eventsNamed, FakeCal, FakeTelegram, memoryGateway, recordingStep, emailText } from "../../../test/support/fakes";
import { MemoryDb } from "../../../test/support/memory-db";
import { reconcileInquiry, type ReconcileDeps } from "./reconcile";

const qualified: Analysis = { verdict: "qualified", reasonCode: null, reason: "Clair.", summary: "Automatiser." };
const notQualified: Analysis = { verdict: "not_qualified", reasonCode: "budget_below_minimum", reason: "Budget.", summary: "" };
const doubt: Analysis = { verdict: "review", reasonCode: "start_too_far", reason: "Démarrage flou.", summary: "" };

function world() {
  const db = new MemoryDb();
  const cal = new FakeCal();
  const telegram = new FakeTelegram();
  const mail = memoryGateway(db);
  const deps: ReconcileDeps = { repo: db, cal, gateway: mail.gateway, telegram, timings: DEFAULT_REVIEW_TIMINGS };

  async function ingest(fixture: keyof typeof calFixtures, patch: (payload: Record<string, unknown>) => void = () => {}) {
    const json = loadCalFixture(fixture);
    patch(json.payload as Record<string, unknown>);
    return db.ingestBookingRequest(toIngestInput(parseBookingRequested(json), db.now()));
  }

  async function record(inquiryId: string, analysis: Analysis) {
    await db.recordDecision(inquiryId, decide(analysis));
  }

  async function reconcile(inquiryId: string) {
    const recorded = recordingStep();
    const outcome = await reconcileInquiry({ inquiryId }, deps, recorded.step);
    return { outcome, ...recorded };
  }

  return { db, cal, telegram, mail, deps, ingest, record, reconcile };
}

describe("réconciliation d'une demande", () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  it("qualifiée → confirmée dans Cal.com, verdict daté, rappels et suivi démarrés, aucun email ; puis plus rien", async () => {
    w.cal.confirmMeetingUrl = "https://app.cal.com/video/fx";
    const { inquiryId, bookingId } = await w.ingest("qualified");
    await w.record(inquiryId, qualified);

    const { outcome, events } = await w.reconcile(inquiryId);
    expect(outcome.actions).toEqual([
      `cal_confirm:${bookingId}`,
      `start_reminders:${bookingId}`,
      `start_followup:${bookingId}`,
    ]);
    expect(w.cal.actions()).toEqual(["confirm:fx-qualified-0001"]);
    expect(w.db.booking(bookingId)).toMatchObject({ status: "accepted", meetingUrl: "https://app.cal.com/video/fx" });
    expect(w.db.inquiry(inquiryId).verdictSentAt).toEqual(expect.any(String));
    expect(events).toEqual([
      {
        name: "scout/booking.confirmed",
        data: { bookingId, inquiryId, prospectId: w.db.inquiry(inquiryId).prospectId },
        id: `reminders:${bookingId}`,
      },
      { name: "scout/booking.followup", data: { bookingId, inquiryId }, id: `followup:${bookingId}` },
    ]);
    expect(w.db.booking(bookingId).followupStartedAt).toEqual(expect.any(String));
    expect(w.mail.sent).toHaveLength(0);

    const again = await w.reconcile(inquiryId);
    expect(again.outcome).toMatchObject({ passes: 1, actions: [] });
    expect(again.events).toHaveLength(0);
  });

  it("non qualifiée → refusée avec le motif bienveillant, puis un seul email de refus", async () => {
    const { inquiryId, bookingId } = await w.ingest("budget");
    await w.record(inquiryId, notQualified);

    await w.reconcile(inquiryId);
    expect(w.cal.calls[0]).toEqual({ action: "decline", uid: "fx-budget-0003", reason: declineReason("free_resources") });
    expect(w.db.booking(bookingId)).toMatchObject({ status: "rejected", closedReason: "declined" });
    expect(w.db.inquiry(inquiryId).verdictSentAt).toEqual(expect.any(String));
    expect(w.mail.sent).toHaveLength(1);
    expect(emailText(w.mail.sent[0])).toContain("ressources gratuites");

    await w.reconcile(inquiryId);
    expect(w.mail.sent).toHaveLength(1);
  });

  it("le prospect a annulé pendant le tri → Cal.com refuse, la relecture fait foi, aucun email", async () => {
    const { inquiryId, bookingId } = await w.ingest("budget");
    await w.record(inquiryId, notQualified);
    w.cal.statuses.set("fx-budget-0003", "cancelled");

    await w.reconcile(inquiryId);
    expect(w.db.booking(bookingId)).toMatchObject({ status: "cancelled", closedReason: "cancelled" });
    expect(w.db.inquiry(inquiryId).verdictSentAt).toBeNull();
    expect(w.mail.sent).toHaveLength(0);
  });

  it("le consultant a confirmé lui-même dans Cal.com → considéré fait", async () => {
    const { inquiryId, bookingId } = await w.ingest("qualified");
    await w.record(inquiryId, qualified);
    w.cal.statuses.set("fx-qualified-0001", "accepted");

    await w.reconcile(inquiryId);
    expect(w.db.booking(bookingId).status).toBe("accepted");
    expect(w.db.inquiry(inquiryId).verdictSentAt).toEqual(expect.any(String));
  });

  it("refus définitif de Cal.com sur une réservation toujours en attente → erreur non réessayable", async () => {
    const { inquiryId } = await w.ingest("qualified");
    await w.record(inquiryId, qualified);
    w.cal.confirmBooking.mockRejectedValueOnce(Object.assign(new (await import("@/lib/cal/api")).CalApiError("Cal.com 403", 403)));
    await expect(w.reconcile(inquiryId)).rejects.toBeInstanceOf(NonRetriableError);
  });

  it("doute → avis créé (échéance, relance), minuteur démarré une seule fois", async () => {
    const { inquiryId, bookingId } = await w.ingest("review");
    await w.record(inquiryId, doubt);

    const { events } = await w.reconcile(inquiryId);
    const review = w.db.reviewOf(bookingId)!;
    expect(review).toMatchObject({
      inquiryId,
      dueAt: new Date(w.db.clock.getTime() + 24 * HOUR_MS).toISOString(),
      relaunchAt: new Date(w.db.clock.getTime() + 4 * HOUR_MS).toISOString(),
      timerStartedAt: expect.any(String),
      resolution: null,
    });
    expect(events).toEqual([
      { name: "scout/review.requested", data: { inquiryId, bookingId, promptId: review.id }, id: `review:${bookingId}` },
    ]);
    expect(w.cal.calls).toHaveLength(0);

    expect((await w.reconcile(inquiryId)).events).toHaveLength(0);
  });

  it("doute accepté → confirmé, rappels, message Telegram mis à jour sans boutons", async () => {
    const { inquiryId, bookingId } = await w.ingest("review");
    await w.record(inquiryId, doubt);
    await w.reconcile(inquiryId);
    const review = w.db.reviewOf(bookingId)!;
    review.messageId = 900;

    expect((await w.db.resolveReview(review.id, "accepted")).outcome).toBe("resolved");
    const { outcome } = await w.reconcile(inquiryId);
    expect(outcome.actions).toEqual([
      `cal_confirm:${bookingId}`,
      `start_reminders:${bookingId}`,
      `start_followup:${bookingId}`,
      `sync_prompt:${review.id}`,
    ]);
    expect(w.db.inquiry(inquiryId)).toMatchObject({ status: "qualified", decidedBy: "consultant" });
    expect(w.telegram.edits).toEqual([expect.objectContaining({ messageId: 900 })]);
    expect(w.telegram.edits[0]?.text).toContain("Accepté");
    expect(w.telegram.edits[0]?.buttons).toBeUndefined();
    expect(w.db.prompt(review.id).messageSyncedAt).toEqual(expect.any(String));
  });

  it("doute refusé → refus avec le motif proposé par l'analyse, email, message et relance mis à jour", async () => {
    const { inquiryId, bookingId } = await w.ingest("review");
    await w.record(inquiryId, doubt);
    await w.reconcile(inquiryId);
    const review = w.db.reviewOf(bookingId)!;
    Object.assign(review, { messageId: 900, relaunchMessageId: 901 });

    await w.db.resolveReview(review.id, "refused");
    await w.reconcile(inquiryId);
    expect(w.db.inquiry(inquiryId)).toMatchObject({ status: "not_qualified", reasonCode: "start_too_far", alternative: "come_back_later" });
    expect(w.cal.calls[0]).toMatchObject({ action: "decline", reason: declineReason("come_back_later") });
    expect(emailText(w.mail.sent[0])).toContain("quand le projet sera mûr");
    expect(w.telegram.edits.map((edit) => edit.messageId)).toEqual([900, 901]);
  });

  it("message Telegram introuvable → la mise à jour est abandonnée sans bloquer", async () => {
    const { inquiryId, bookingId } = await w.ingest("review");
    await w.record(inquiryId, doubt);
    await w.reconcile(inquiryId);
    const review = w.db.reviewOf(bookingId)!;
    review.messageId = 900;
    await w.db.resolveReview(review.id, "accepted");
    w.telegram.editMessageText.mockRejectedValueOnce(new TelegramApiError("Telegram 400", 400, "message to edit not found"));

    await w.reconcile(inquiryId);
    expect(w.db.prompt(review.id).messageSyncedAt).toEqual(expect.any(String));
  });

  it("deuxième réservation du même prospect → la première est annulée dans Cal.com, motif qui cite la nouvelle", async () => {
    const first = await w.ingest("qualified");
    await w.record(first.inquiryId, qualified);
    await w.reconcile(first.inquiryId);

    w.db.advance(HOUR_MS);
    const second = await w.ingest("qualified", (p) => {
      p.uid = "fx-qualified-0002";
      p.startTime = "2027-01-19T09:00:00.000Z";
      p.endTime = "2027-01-19T09:30:00.000Z";
    });
    expect(second.replacedInquiryId).toBe(first.inquiryId);

    const { outcome, events } = await w.reconcile(first.inquiryId);
    expect(outcome.actions).toEqual([`cal_cancel:${first.bookingId}`, `signal_closed:${first.bookingId}`]);
    expect(w.cal.calls.at(-1)).toEqual({
      action: "cancel",
      uid: "fx-qualified-0001",
      reason: replacedCancelReason(new Date("2027-01-19T09:00:00.000Z")),
    });
    expect(w.db.booking(first.bookingId)).toMatchObject({ status: "cancelled", closedReason: "replaced" });
    expect(eventsNamed(events, "scout/booking.closed")).toEqual([
      { name: "scout/booking.closed", data: { bookingId: first.bookingId, inquiryId: first.inquiryId }, id: `closed:${first.bookingId}` },
    ]);
    expect([...w.db.inquiries.values()].filter((i) => i.isActive)).toHaveLength(1);

    // Écho : Cal.com renvoie BOOKING_CANCELLED, la fermeture ne change rien.
    await w.db.closeBooking("fx-qualified-0001", "cancelled", "cancelled");
    expect(w.db.booking(first.bookingId).closedReason).toBe("replaced");
    expect((await w.reconcile(first.inquiryId)).outcome.actions).toEqual([]);
  });

  it("décalage survenu pendant le tri → c'est la nouvelle réservation qui est confirmée", async () => {
    const { inquiryId, bookingId } = await w.ingest("review", (p) => {
      p.responses = { ...(p.responses as object), besoin: { value: "[qualifie] Automatiser la facturation." } };
    });
    const moved = await w.ingest("requestedReschedule");
    expect(moved).toMatchObject({ mode: "rescheduled", inquiryId });

    await w.record(inquiryId, qualified);
    const { outcome } = await w.reconcile(inquiryId);
    expect(outcome.actions).toEqual([
      `cal_confirm:${moved.bookingId}`,
      `signal_closed:${bookingId}`,
      `start_reminders:${moved.bookingId}`,
      `start_followup:${moved.bookingId}`,
    ]);
    expect(w.cal.actions()).toEqual(["confirm:fx-review-0005-r1"]);
    expect(w.db.booking(bookingId)).toMatchObject({ closedReason: "rescheduled", status: "cancelled" });
  });

  it("décalage d'un rendez-vous confirmé → reconfirmé sans nouvelle analyse, rappels sur le nouvel horaire", async () => {
    const first = await w.ingest("review");
    await w.record(first.inquiryId, qualified);
    await w.reconcile(first.inquiryId);
    expect(w.db.booking(first.bookingId).remindersStartedAt).toEqual(expect.any(String));

    const moved = await w.ingest("requestedReschedule");
    const { outcome, events } = await w.reconcile(first.inquiryId);
    expect(outcome.actions).toEqual([
      `cal_confirm:${moved.bookingId}`,
      `signal_closed:${first.bookingId}`,
      `start_reminders:${moved.bookingId}`,
      `start_followup:${moved.bookingId}`,
    ]);
    expect(eventsNamed(events, "scout/booking.confirmed")).toHaveLength(1);
    expect(eventsNamed(events, "scout/booking.followup").map((e) => e.id)).toEqual([`followup:${moved.bookingId}`]);
    expect(eventsNamed(events, "scout/booking.confirmed")[0]?.id).toBe(`reminders:${moved.bookingId}`);
  });
});
