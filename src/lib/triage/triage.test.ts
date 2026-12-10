import { NonRetriableError } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeAnalyzer } from "@/lib/analyzer/fake";
import { parseBookingRequested, toIngestInput } from "@/lib/cal/payload";
import { DIRECT_EVENT_TYPE_ID, loadCalFixture, type calFixtures } from "../../../test/fixtures/cal";
import { recordingStep } from "../../../test/support/fakes";
import { MemoryDb } from "../../../test/support/memory-db";
import { triageBooking, type TriageDeps } from "./triage";

describe("tri d'une réservation", () => {
  let db: MemoryDb;
  let analyzer: ReturnType<typeof createFakeAnalyzer>;
  let deps: TriageDeps;

  beforeEach(() => {
    db = new MemoryDb();
    analyzer = createFakeAnalyzer();
    vi.spyOn(analyzer, "analyze");
    deps = { repo: db, analyzer, directEventTypeId: DIRECT_EVENT_TYPE_ID };
  });

  function webhook(fixture: keyof typeof calFixtures, patch: (payload: Record<string, unknown>) => void = () => {}) {
    const json = loadCalFixture(fixture);
    patch(json.payload as Record<string, unknown>);
    return db.addWebhookEvent(json);
  }

  /** Premier essai interrompu juste après l'ingestion. */
  async function ingestOnly(webhookEventId: string) {
    const { payload } = await db.getWebhookEvent(webhookEventId);
    return db.ingestBookingRequest(toIngestInput(parseBookingRequested(payload), db.now()));
  }

  async function triage(webhookEventId: string) {
    const recorded = recordingStep();
    const outcome = await triageBooking({ webhookEventId }, deps, recorded.step);
    return { outcome, ...recorded };
  }

  it("qualifiée → décision enregistrée, demande signalée au réconciliateur, webhook traité", async () => {
    const event = webhook("qualified");
    const { outcome, ids, events } = await triage(event);

    expect(outcome).toMatchObject({ mode: "created", decision: "qualified", inquiryStatus: "pending" });
    expect(ids).toEqual(["ingest", "load", "analyze", "decide", "inquiry-changed", "finish"]);
    expect(db.inquiry(outcome.inquiryId)).toMatchObject({ status: "qualified", decidedBy: "scout", decidedAt: expect.any(String) });
    expect(events).toEqual([{ name: "scout/inquiry.changed", data: { inquiryId: outcome.inquiryId } }]);
    expect(db.webhookEvents.get(event)?.status).toBe("dispatched");
  });

  it("non qualifiée → motif et alternative enregistrés", async () => {
    const { outcome } = await triage(webhook("startTooFar"));
    expect(db.inquiry(outcome.inquiryId)).toMatchObject({
      status: "not_qualified",
      reasonCode: "start_too_far",
      alternative: "come_back_later",
    });
  });

  it("doute ou échec d'analyse → soumis au consultant, jamais refusé", async () => {
    for (const fixture of ["review", "analysisFailure"] as const) {
      const { outcome } = await triage(webhook(fixture));
      expect(outcome.decision).toBe("in_review");
      expect(db.inquiry(outcome.inquiryId)).toMatchObject({ status: "in_review", decidedBy: null, decidedAt: null });
    }
  });

  it("rejeu après la décision → ni nouvelle analyse ni nouvelle décision, demande tout de même signalée", async () => {
    const event = webhook("qualified");
    await triage(event);
    vi.mocked(analyzer.analyze).mockClear();

    const { outcome, ids, events } = await triage(event);
    expect(outcome).toMatchObject({ mode: "existing", decision: null, inquiryStatus: "qualified" });
    expect(ids).toEqual(["ingest", "inquiry-changed", "finish"]);
    expect(analyzer.analyze).not.toHaveBeenCalled();
    expect(events).toHaveLength(1);
  });

  it("nouvel essai d'une demande pas encore décidée → analysée", async () => {
    const event = webhook("qualified");
    await ingestOnly(event);
    const { outcome } = await triage(event);
    expect(outcome).toMatchObject({ mode: "existing", decision: "qualified" });
  });

  it("deuxième réservation du même prospect → les deux demandes sont signalées", async () => {
    const first = await triage(webhook("qualified"));
    const second = await triage(
      webhook("qualified", (p) => {
        p.uid = "fx-qualified-0002";
      }),
    );
    expect(second.events.map((e) => e.data.inquiryId)).toEqual([second.outcome.inquiryId, first.outcome.inquiryId]);
    expect(db.inquiry(first.outcome.inquiryId)).toMatchObject({ status: "replaced", isActive: false });
  });

  it("demande remplacée avant son tri → tri sauté, sans analyse", async () => {
    const first = webhook("qualified");
    const interrupted = await ingestOnly(first);
    await triage(
      webhook("qualified", (p) => {
        p.uid = "fx-qualified-0002";
      }),
    );
    expect(db.inquiry(interrupted.inquiryId).status).toBe("replaced");
    vi.mocked(analyzer.analyze).mockClear();

    const { outcome } = await triage(first);
    expect(outcome).toMatchObject({ mode: "existing", inquiryStatus: "replaced", decision: null });
    expect(analyzer.analyze).not.toHaveBeenCalled();
  });

  it("décalage à confirmer → même demande, aucune nouvelle analyse", async () => {
    const original = await triage(webhook("review"));
    vi.mocked(analyzer.analyze).mockClear();

    const { outcome, events } = await triage(webhook("requestedReschedule"));
    expect(outcome).toMatchObject({ mode: "rescheduled", inquiryId: original.outcome.inquiryId, decision: null });
    expect(analyzer.analyze).not.toHaveBeenCalled();
    expect(events).toEqual([{ name: "scout/inquiry.changed", data: { inquiryId: original.outcome.inquiryId } }]);
  });

  it("payload invalide → erreur non réessayable, rien n'est ingéré", async () => {
    const event = db.addWebhookEvent({ triggerEvent: "BOOKING_REQUESTED", payload: { uid: "x" } });
    await expect(triage(event)).rejects.toBeInstanceOf(NonRetriableError);
    expect(db.inquiries.size).toBe(0);
  });

  it("cas évident → refusé par la règle, sans appel à Claude", async () => {
    const { outcome, ids } = await triage(webhook("budget"));
    expect(ids).toEqual(["ingest", "load", "decide", "inquiry-changed", "finish"]);
    expect(analyzer.analyze).not.toHaveBeenCalled();
    expect(db.inquiry(outcome.inquiryId)).toMatchObject({
      status: "not_qualified",
      decidedBy: "rule",
      reasonCode: "budget_below_minimum",
      reason: "Cas évident : Budget « Moins de 3 000 € HT ».",
      alternative: "free_resources",
    });
  });

  it("aucun cas évident → Claude décide (hors périmètre : Scout)", async () => {
    const { outcome } = await triage(webhook("outOfScope"));
    expect(analyzer.analyze).toHaveBeenCalledTimes(1);
    expect(db.inquiry(outcome.inquiryId)).toMatchObject({ status: "not_qualified", decidedBy: "scout", reasonCode: "out_of_scope" });
  });

  it("rendez-vous direct → confirmé par le consultant, sans analyse ni règle", async () => {
    const event = webhook("direct", (p) => {
      // Même avec une réponse évidente, l'event direct n'est jamais écarté.
      (p.responses as Record<string, unknown>).budget = { value: "Moins de 3 000 € HT" };
    });
    const { outcome, ids } = await triage(event);
    expect(ids).toEqual(["ingest", "load", "decide", "inquiry-changed", "finish"]);
    expect(analyzer.analyze).not.toHaveBeenCalled();
    expect(db.inquiry(outcome.inquiryId)).toMatchObject({
      source: "direct_link",
      status: "qualified",
      decidedBy: "consultant",
      reasonCode: null,
    });
  });

  it("sans event direct configuré → l'event caché est trié comme une réservation ordinaire", async () => {
    deps = { ...deps, directEventTypeId: null };
    const { outcome } = await triage(webhook("direct"));
    expect(db.inquiry(outcome.inquiryId)).toMatchObject({ source: "booking", decidedBy: "scout" });
  });

  describe("prospect déjà absent", () => {
    /** Rendez-vous passé du même prospect, marqué avec cette présence. */
    async function pastBooking(attendance: "absent" | "relevant", fixture: keyof typeof calFixtures = "qualified") {
      const { outcome } = await triage(
        webhook(fixture, (p) => {
          p.uid = `fx-passe-${attendance}`;
          p.startTime = "2026-11-10T09:00:00.000Z";
          p.endTime = "2026-11-10T09:30:00.000Z";
        }),
      );
      const booking = db.bookingByUid(`fx-passe-${attendance}`);
      Object.assign(booking, { status: "accepted", attendance, attendanceRecordedAt: db.now() });
      return outcome;
    }

    it("qualifié → doute, avec la mention de l'absence", async () => {
      await pastBooking("absent");
      const { outcome } = await triage(webhook("qualified"));
      expect(outcome.decision).toBe("in_review");
      expect(db.inquiry(outcome.inquiryId)).toMatchObject({ status: "in_review", decidedBy: null });
      expect(db.inquiry(outcome.inquiryId).reason).toContain("absent au rendez-vous du mardi 10 novembre à 10 h");
    });

    it("la dernière présence renseignée fait foi : présent ensuite → qualifié", async () => {
      await pastBooking("absent");
      const later = await triage(
        webhook("qualified", (p) => {
          p.uid = "fx-passe-ensuite";
          p.startTime = "2026-11-12T09:00:00.000Z";
          p.endTime = "2026-11-12T09:30:00.000Z";
        }),
      );
      Object.assign(db.bookingByUid("fx-passe-ensuite"), { status: "accepted", attendance: "relevant", attendanceRecordedAt: db.now() });
      expect(later.outcome.inquiryId).toBeTruthy();
      const { outcome } = await triage(webhook("qualified"));
      expect(db.inquiry(outcome.inquiryId).status).toBe("qualified");
    });

    it("non qualifié → reste refusé ; rendez-vous direct → confirmé", async () => {
      await pastBooking("absent");
      const refused = await triage(webhook("outOfScope", (p) => {
        (p.responses as Record<string, { value: unknown }>).email!.value = "claire.moreau@example.com";
      }));
      expect(db.inquiry(refused.outcome.inquiryId).status).toBe("not_qualified");

      const direct = await triage(webhook("direct", (p) => {
        p.uid = "fx-direct-apres-absence";
        (p.responses as Record<string, { value: unknown }>).email!.value = "claire.moreau@example.com";
      }));
      expect(db.inquiry(direct.outcome.inquiryId)).toMatchObject({ status: "qualified", decidedBy: "consultant" });
    });
  });
});
