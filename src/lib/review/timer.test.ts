import { beforeEach, describe, expect, it } from "vitest";
import { parseBookingRequested, toIngestInput } from "@/lib/cal/payload";
import { decide } from "@/lib/domain/decision";
import { DEFAULT_REVIEW_TIMINGS, HOUR_MS } from "@/lib/domain/schedule";
import { reviewTimer } from "@/lib/inngest/functions/review-timer";
import { reconcileInquiry } from "@/lib/reconcile/reconcile";
import { loadCalFixture } from "../../../test/fixtures/cal";
import { emailText, FakeCal, FakeTelegram, memoryGateway, recordingStep } from "../../../test/support/fakes";
import { MemoryDb } from "../../../test/support/memory-db";
import { ReviewNotDueError, runReviewTimer } from "./timer";

function world() {
  const db = new MemoryDb();
  const telegram = new FakeTelegram();
  const cal = new FakeCal();
  const mail = memoryGateway(db);

  /** Doute ingéré, décidé et réconcilié : avis créé, minuteur demandé. */
  async function doubt(startTime = "2027-01-12T09:00:00.000Z") {
    const json = loadCalFixture("review");
    const payload = json.payload as Record<string, unknown>;
    payload.startTime = startTime;
    payload.endTime = new Date(Date.parse(startTime) + 30 * 60_000).toISOString();
    const ingest = await db.ingestBookingRequest(toIngestInput(parseBookingRequested(json), db.now()));
    await db.recordDecision(
      ingest.inquiryId,
      decide({ verdict: "review", reasonCode: "unclear_need", reason: "Besoin flou.", summary: "" }),
    );
    await reconcile(ingest.inquiryId);
    const prompt = db.reviewOf(ingest.bookingId)!;
    return { ...ingest, promptId: prompt.id, input: { inquiryId: ingest.inquiryId, bookingId: ingest.bookingId, promptId: prompt.id } };
  }

  async function reconcile(inquiryId: string) {
    return reconcileInquiry(
      { inquiryId },
      { repo: db, cal, gateway: mail.gateway, telegram, timings: DEFAULT_REVIEW_TIMINGS },
      recordingStep().step,
    );
  }

  /** Le temps passe jusqu'au réveil demandé ; `during` simule ce qui arrive pendant le sommeil. */
  function timerStep(during: (id: string) => Promise<void> | void = () => {}) {
    const pending: Array<Promise<void> | void> = [];
    const recorded = recordingStep();
    const sleepUntil = recorded.step.sleepUntil;
    recorded.step.sleepUntil = async (id, at) => {
      await sleepUntil(id, at);
      db.setClock(at);
      pending.push(during(id));
      await Promise.all(pending);
    };
    return recorded;
  }

  return { db, telegram, cal, mail, doubt, reconcile, timerStep, deps: { repo: db, gateway: mail.gateway, telegram } };
}

describe("minuteur d'un doute", () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  it("email d'attente, puis Telegram, relance à + 4 h, confirmation par défaut à l'échéance", async () => {
    const { input, inquiryId, bookingId } = await w.doubt();
    const received = w.db.clock.getTime();
    const recorded = w.timerStep();

    const outcome = await runReviewTimer(input, w.deps, recorded.step);
    expect(outcome).toEqual({ status: "defaulted" });
    expect(recorded.ids).toEqual(["pending-email", "notify", "wait-relaunch", "relaunch", "wait-deadline", "default", "changed-after-default"]);
    expect(recorded.sleeps.map((s) => s.at.getTime())).toEqual([received + 4 * HOUR_MS, received + 24 * HOUR_MS]);

    // Email d'attente avec l'heure limite, avant la notification.
    expect(w.mail.sent).toHaveLength(1);
    expect(emailText(w.mail.sent[0])).toContain("au plus tard le mardi 24 novembre à 11 h 15 (heure de Paris)");

    // Notification, puis relance en réponse au message d'origine, chacune avec les boutons.
    const [notice, relaunch] = w.telegram.sent;
    expect(notice?.buttons?.[0]).toHaveLength(2);
    expect(relaunch).toMatchObject({ replyTo: notice?.messageId });
    expect(relaunch?.buttons?.[0]).toHaveLength(2);
    expect(w.db.prompt(input.promptId)).toMatchObject({ messageId: notice?.messageId, relaunchMessageId: relaunch?.messageId });

    // Défaut : confirmé par défaut, puis le réconciliateur confirme et met les deux messages à jour.
    expect(w.db.inquiry(inquiryId)).toMatchObject({ status: "qualified", decidedBy: "default" });
    expect(recorded.events).toEqual([{ name: "scout/inquiry.changed", data: { inquiryId } }]);
    await w.reconcile(inquiryId);
    expect(w.cal.actions()).toEqual([`confirm:${w.db.booking(bookingId).calUid}`]);
    expect(w.telegram.edits.map((e) => e.messageId)).toEqual([notice?.messageId, relaunch?.messageId]);
    expect(w.telegram.edits[0]?.text).toContain("confirmé par défaut");
  });

  it("rendez-vous proche : échéance à début − 2 h, relance sautée si elle tomberait après", async () => {
    const start = new Date(w.db.clock.getTime() + 5 * HOUR_MS).toISOString();
    const { input } = await w.doubt(start);
    expect(w.db.prompt(input.promptId)).toMatchObject({
      dueAt: new Date(Date.parse(start) - 2 * HOUR_MS).toISOString(),
      relaunchAt: null,
    });

    const recorded = w.timerStep();
    await runReviewTimer(input, w.deps, recorded.step);
    expect(recorded.ids).not.toContain("wait-relaunch");
    expect(w.telegram.sent).toHaveLength(1);
  });

  it("chaque étape relit l'avis : répondu pendant le sommeil → ni relance ni défaut", async () => {
    const { input, inquiryId } = await w.doubt();
    const recorded = w.timerStep(async (id) => {
      if (id === "wait-relaunch") await w.db.resolveReview(input.promptId, "accepted");
    });
    const outcome = await runReviewTimer(input, w.deps, recorded.step);
    expect(outcome).toEqual({ status: "already_resolved" });
    expect(w.telegram.sent).toHaveLength(1);
    expect(w.db.inquiry(inquiryId).decidedBy).toBe("consultant");
  });

  it("répondu avant la notification → ni email ni Telegram", async () => {
    const { input } = await w.doubt();
    await w.db.resolveReview(input.promptId, "refused");
    const outcome = await runReviewTimer(input, w.deps, w.timerStep().step);
    expect(outcome).toEqual({ status: "resolved_before_notice" });
    expect(w.mail.sent).toHaveLength(0);
    expect(w.telegram.sent).toHaveLength(0);
  });

  it("résolu pendant l'envoi de la notification → le réconciliateur est prévenu", async () => {
    const { input, inquiryId } = await w.doubt();
    w.telegram.sendMessage.mockImplementationOnce(async () => {
      await w.db.resolveReview(input.promptId, "accepted");
      return { messageId: 555 };
    });
    const recorded = w.timerStep();
    expect(await runReviewTimer(input, w.deps, recorded.step)).toEqual({ status: "already_resolved" });
    expect(recorded.events).toEqual([{ name: "scout/inquiry.changed", data: { inquiryId } }]);
  });

  it("réveil un peu avant l'échéance (horloges) → erreur réessayable, rien n'est décidé", async () => {
    const { input, inquiryId } = await w.doubt();
    const recorded = recordingStep(); // l'horloge n'avance pas
    await expect(runReviewTimer(input, w.deps, recorded.step)).rejects.toBeInstanceOf(ReviewNotDueError);
    expect(w.db.inquiry(inquiryId).status).toBe("in_review");
  });

  it("prospect désinscrit → email d'attente refusé, le consultant est tout de même sollicité", async () => {
    const { input, prospectId } = await w.doubt();
    await w.db.unsubscribeProspect(prospectId);
    await runReviewTimer(input, w.deps, w.timerStep().step);
    expect(w.mail.sent).toHaveLength(0);
    expect(w.db.emailsOfKind("review_pending")[0]).toMatchObject({ status: "refused", refusalReason: "unsubscribed" });
    expect(w.telegram.sent.length).toBeGreaterThan(0);
  });

  it("annulé par la réponse du consultant (sur l'avis) et par la fermeture de la réservation (pas de la demande)", () => {
    expect(reviewTimer.opts.cancelOn).toEqual([
      expect.objectContaining({ event: expect.objectContaining({ name: "scout/review.answered" }), if: "async.data.promptId == event.data.promptId" }),
      expect.objectContaining({ event: expect.objectContaining({ name: "scout/booking.closed" }), if: "async.data.bookingId == event.data.bookingId" }),
    ]);
  });
});
