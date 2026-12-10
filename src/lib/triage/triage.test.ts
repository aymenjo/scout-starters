import { NonRetriableError } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { consultant } from "@/config/consultant";
import { createFakeAnalyzer } from "@/lib/analyzer/fake";
import { CalApiError, type CalApi } from "@/lib/cal/api";
import type { IngestInput } from "@/lib/cal/payload";
import type { TriageState } from "@/lib/db/repo";
import type { Decision } from "@/lib/domain/decision";
import type { SendParams, SendResult } from "@/lib/email/gateway";
import { loadCalFixture, type calFixtures } from "../../../test/fixtures/cal";
import { CAL_DECLINE_REASON, triageBooking, type StepRunner, type TriageDeps, type TriageRepo } from "./triage";

/** Base en mémoire : une demande et une réservation au plus. */
class MemoryRepo implements TriageRepo {
  payload: unknown;
  state: TriageState | null = null;
  webhookStatus: string | null = null;

  constructor(fixture: keyof typeof calFixtures) {
    this.payload = loadCalFixture(fixture);
  }

  getWebhookEvent = vi.fn(async (id: string) => ({
    id,
    status: "dispatched" as const,
    payload: this.payload as never,
    receivedAt: "2026-11-23T10:15:02.000Z",
  }));

  markWebhookEvent = vi.fn(async (_id: string, patch: { status: string }) => {
    this.webhookStatus = patch.status;
  });

  ingestBookingRequest = vi.fn(async (input: IngestInput) => {
    const created = !this.state;
    this.state ??= {
      inquiry: {
        id: "inq-1",
        prospectId: "pros-1",
        status: "pending",
        decidedBy: null,
        reasonCode: null,
        reason: null,
        summary: null,
        alternative: null,
        answers: input.answers,
        verdictSentAt: null,
      },
      prospect: { company: input.company, role: input.role, website: input.website },
      booking: {
        id: "book-1",
        calUid: input.cal_uid,
        icalUid: input.ical_uid,
        startAt: input.start_at,
        endAt: input.end_at,
        status: "pending",
        meetingUrl: input.meeting_url,
      },
    };
    return { prospectId: "pros-1", inquiryId: "inq-1", bookingId: "book-1", inquiryStatus: this.state.inquiry.status, created };
  });

  getTriageState = vi.fn(async () => structuredClone(this.state!));

  recordDecision = vi.fn(async (_id: string, decision: Decision) => {
    const inquiry = this.state!.inquiry;
    if (inquiry.status !== "pending") return false;
    Object.assign(inquiry, {
      status: decision.status,
      decidedBy: decision.decidedBy,
      reasonCode: decision.reasonCode,
      reason: decision.reason,
      summary: decision.summary,
      alternative: decision.alternative,
    });
    return true;
  });

  markBookingStatus = vi.fn(async (_id: string, status: TriageState["booking"]["status"], extra = {}) => {
    this.state!.booking.status = status;
    const { meetingUrl } = extra as { meetingUrl?: string | null };
    if (meetingUrl) this.state!.booking.meetingUrl = meetingUrl;
  });

  markVerdictSent = vi.fn(async () => {
    this.state!.inquiry.verdictSentAt ??= "2026-11-23T10:16:00.000Z";
  });
}

function fakeCal(meetingUrl: string | null = null) {
  return {
    confirmBooking: vi.fn<CalApi["confirmBooking"]>(async () => ({ meetingUrl })),
    declineBooking: vi.fn<CalApi["declineBooking"]>(async () => {}),
  };
}

function fakeGateway(result: SendResult["status"] = "sent") {
  const sent: SendParams[] = [];
  const send = vi.fn(async (params: SendParams): Promise<SendResult> => {
    sent.push(params);
    if (result === "refused") return { status: "refused", emailId: "e-1", reason: "no_consent" };
    if (result === "duplicate") return { status: "duplicate", emailId: "e-1" };
    return { status: "sent", emailId: "e-1", messageId: "m-1" };
  });
  return { send, sent };
}

function recordingStep() {
  const ids: string[] = [];
  const step: StepRunner = {
    run: async (id, fn) => {
      ids.push(id);
      return fn();
    },
  };
  return { step, ids };
}

const ctx = {
  prospect: { name: "Claire Moreau", email: "claire.moreau@example.com" },
  consultant,
  issuedAt: new Date("2026-11-23T10:16:00Z"),
};

function rendered(params: SendParams | undefined): string {
  const message = params!.render(ctx);
  return JSON.stringify(message);
}

describe("tri d'une réservation", () => {
  let cal: ReturnType<typeof fakeCal>;
  let gateway: ReturnType<typeof fakeGateway>;
  let analyzer: ReturnType<typeof createFakeAnalyzer>;

  function deps(repo: MemoryRepo): TriageDeps {
    return { repo, analyzer, cal, gateway };
  }

  beforeEach(() => {
    cal = fakeCal();
    gateway = fakeGateway();
    analyzer = createFakeAnalyzer();
    vi.spyOn(analyzer, "analyze");
  });

  it("qualifié → confirmé dans Cal.com, email de confirmation, verdict horodaté", async () => {
    const repo = new MemoryRepo("qualified");
    const { step, ids } = recordingStep();

    const outcome = await triageBooking({ webhookEventId: "evt-1" }, deps(repo), step);

    expect(outcome).toEqual({ status: "done", inquiryId: "inq-1", decision: "qualified", decidedBy: "scout", email: "sent" });
    expect(ids).toEqual(["ingest", "analyze", "decide", "cal-confirm", "send-verdict", "finish"]);
    expect(cal.confirmBooking).toHaveBeenCalledWith("fx-qualified-0001");
    expect(cal.declineBooking).not.toHaveBeenCalled();
    expect(repo.state!.inquiry).toMatchObject({ status: "qualified", decidedBy: "scout", verdictSentAt: expect.any(String) });
    expect(repo.state!.booking.status).toBe("accepted");
    expect(repo.webhookStatus).toBe("dispatched");

    const [params] = gateway.sent;
    expect(params).toMatchObject({
      kind: "booking_confirmed",
      idempotencyKey: "verdict:inq-1",
      prospectId: "pros-1",
      inquiryId: "inq-1",
    });
    const attachment = params!.attachments!(ctx)[0];
    expect(attachment?.content).toContain("UID:fx-qualified-0001@Cal.com");
  });

  it("le lien visio créé à la confirmation figure dans l'email", async () => {
    cal = fakeCal("https://meet.example/abc");
    const repo = new MemoryRepo("qualified");
    await triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step);
    expect(repo.state!.booking.meetingUrl).toBe("https://meet.example/abc");
    expect(rendered(gateway.sent[0])).toContain("https://meet.example/abc");
  });

  it("démarrage lointain → refusé (motif neutre côté Cal.com), email « revenez quand le projet sera mûr »", async () => {
    const repo = new MemoryRepo("startTooFar");
    const outcome = await triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step);

    expect(outcome).toMatchObject({ status: "done", decision: "not_qualified", decidedBy: "scout" });
    expect(cal.declineBooking).toHaveBeenCalledWith("fx-start-far-0002", CAL_DECLINE_REASON);
    expect(repo.state!.booking.status).toBe("rejected");
    expect(repo.state!.inquiry).toMatchObject({ reasonCode: "start_too_far", alternative: "come_back_later" });
    expect(gateway.sent[0]?.kind).toBe("booking_declined");
    expect(rendered(gateway.sent[0])).toContain("quand le projet sera mûr");
  });

  it("budget insuffisant → refusé, email avec les ressources gratuites", async () => {
    const repo = new MemoryRepo("budget");
    await triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step);
    expect(repo.state!.inquiry).toMatchObject({ reasonCode: "budget_below_minimum", alternative: "free_resources" });
    expect(rendered(gateway.sent[0])).toContain("ressources gratuites");
  });

  it("doute ou échec d'analyse → confirmé par défaut, jamais refusé", async () => {
    for (const fixture of ["review", "analysisFailure"] as const) {
      cal = fakeCal();
      gateway = fakeGateway();
      const repo = new MemoryRepo(fixture);
      const outcome = await triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step);
      expect(outcome).toMatchObject({ decision: "qualified", decidedBy: "default" });
      expect(cal.confirmBooking).toHaveBeenCalled();
      expect(cal.declineBooking).not.toHaveBeenCalled();
      expect(gateway.sent[0]?.kind).toBe("booking_confirmed");
    }
  });

  it("sans consentement → email refusé par la passerelle, verdict non horodaté", async () => {
    gateway = fakeGateway("refused");
    const repo = new MemoryRepo("noConsent");
    const outcome = await triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step);
    expect(outcome).toMatchObject({ status: "done", email: "refused" });
    expect(repo.state!.inquiry.verdictSentAt).toBeNull();
  });

  it("rejeu après un verdict envoyé → arrêt, sans analyse ni appel Cal.com", async () => {
    const repo = new MemoryRepo("qualified");
    await triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step);
    vi.clearAllMocks();

    const { step, ids } = recordingStep();
    const outcome = await triageBooking({ webhookEventId: "evt-1" }, deps(repo), step);
    expect(outcome).toEqual({ status: "skipped", reason: "verdict_already_sent", inquiryId: "inq-1" });
    expect(ids).toEqual(["ingest", "finish"]);
    expect(analyzer.analyze).not.toHaveBeenCalled();
    expect(cal.confirmBooking).not.toHaveBeenCalled();
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it("reprise après un échec d'envoi → ni nouvelle analyse ni second appel Cal.com", async () => {
    const repo = new MemoryRepo("qualified");
    gateway.send.mockRejectedValueOnce(new Error("SMTP indisponible"));
    await expect(triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step)).rejects.toThrow("SMTP");
    expect(repo.state!.booking.status).toBe("accepted");
    vi.clearAllMocks();

    const outcome = await triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step);
    expect(outcome).toMatchObject({ status: "done", decision: "qualified", email: "sent" });
    expect(analyzer.analyze).not.toHaveBeenCalled();
    expect(cal.confirmBooking).not.toHaveBeenCalled();
    expect(gateway.send).toHaveBeenCalledTimes(1);
  });

  it("refus définitif de Cal.com (4xx) → erreur non réessayable, aucun email", async () => {
    cal.confirmBooking.mockRejectedValue(new CalApiError("Cal.com 404", 404));
    const repo = new MemoryRepo("qualified");
    await expect(triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step)).rejects.toBeInstanceOf(
      NonRetriableError,
    );
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it("erreur passagère de Cal.com (5xx) → erreur réessayable", async () => {
    cal.confirmBooking.mockRejectedValue(new CalApiError("Cal.com 503", 503));
    const repo = new MemoryRepo("qualified");
    const error = await triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step).catch((e) => e);
    expect(error).toBeInstanceOf(CalApiError);
    expect(error).not.toBeInstanceOf(NonRetriableError);
  });

  it("payload invalide → erreur non réessayable, rien n'est ingéré", async () => {
    const repo = new MemoryRepo("qualified");
    repo.payload = { triggerEvent: "BOOKING_REQUESTED", payload: { uid: "x" } };
    await expect(triageBooking({ webhookEventId: "evt-1" }, deps(repo), recordingStep().step)).rejects.toBeInstanceOf(
      NonRetriableError,
    );
    expect(repo.ingestBookingRequest).not.toHaveBeenCalled();
  });
});
