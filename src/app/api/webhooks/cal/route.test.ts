import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signCalPayload } from "@/lib/cal/signature";
import { resetEnvCache } from "@/lib/env";
import { readCalFixture } from "../../../../../test/fixtures/cal";

const repo = vi.hoisted(() => ({
  insertWebhookEvent: vi.fn(),
  findWebhookEvent: vi.fn(),
  markWebhookEvent: vi.fn(),
}));
const send = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db/repo", () => repo);
vi.mock("@/lib/inngest/client", () => ({ inngest: { send } }));

const { POST } = await import("./route");

const SECRET = "whsec_test";
const ENV = {
  APP_URL: "http://localhost:3000",
  SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_SERVICE_ROLE_KEY: "service-role",
  TOKEN_SECRET: "x".repeat(32),
  CAL_WEBHOOK_SECRET: SECRET,
  CAL_API_MODE: "fake",
  ANALYZER_MODE: "fake",
  EMAIL_TRANSPORT: "smtp",
  EMAIL_FROM: "Scout <scout@localhost>",
  TELEGRAM_MODE: "fake",
};
const saved = { ...process.env };

function setEnv(extra: Record<string, string> = {}) {
  process.env = { ...saved, ...ENV, ...extra };
  resetEnvCache();
}

function post(body: string, signature: string | null = signCalPayload(body, SECRET)) {
  const headers = new Headers({ "content-type": "application/json", "user-agent": "Cal.com" });
  if (signature !== null) headers.set("x-cal-signature-256", signature);
  return POST(new NextRequest("http://localhost:3000/api/webhooks/cal", { method: "POST", body, headers }));
}

const qualified = readCalFixture("qualified");

describe("POST /api/webhooks/cal", () => {
  beforeEach(() => {
    setEnv();
    vi.clearAllMocks();
    repo.insertWebhookEvent.mockResolvedValue({ id: "evt-1", status: "received" });
    send.mockResolvedValue({ ids: ["inngest-1"] });
  });

  afterAll(() => {
    process.env = saved;
    resetEnvCache();
  });

  it("signature absente ou invalide → 401, rien n'est enregistré", async () => {
    expect((await post(qualified, null)).status).toBe(401);
    expect((await post(qualified, signCalPayload(qualified, "autre"))).status).toBe(401);
    expect((await post(`${qualified} `, signCalPayload(qualified, SECRET))).status).toBe(401);
    expect(repo.insertWebhookEvent).not.toHaveBeenCalled();
  });

  it("BOOKING_REQUESTED → enregistré puis transmis à Inngest avec l'id du webhook_event", async () => {
    const response = await post(qualified);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "dispatched" });

    expect(repo.insertWebhookEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId: "BOOKING_REQUESTED:fx-qualified-0001",
        triggerEvent: "BOOKING_REQUESTED",
        rawBody: qualified,
        status: "received",
        headers: { "content-type": "application/json", "user-agent": "Cal.com" },
      }),
    );
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "cal/booking.requested",
        id: "evt-1",
        data: { webhookEventId: "evt-1", calUid: "fx-qualified-0001" },
      }),
    );
    expect(repo.markWebhookEvent).toHaveBeenCalledWith("evt-1", { status: "dispatched" });
  });

  it("doublon déjà transmis → 200 sans nouveau traitement", async () => {
    repo.insertWebhookEvent.mockResolvedValue(null);
    repo.findWebhookEvent.mockResolvedValue({ id: "evt-1", status: "dispatched" });
    const response = await post(qualified);
    expect(await response.json()).toEqual({ status: "duplicate" });
    expect(send).not.toHaveBeenCalled();
  });

  it("doublon resté `received` (envoi précédent en échec) → retransmis avec le même id", async () => {
    repo.insertWebhookEvent.mockResolvedValue(null);
    repo.findWebhookEvent.mockResolvedValue({ id: "evt-1", status: "received" });
    expect(await (await post(qualified)).json()).toEqual({ status: "dispatched" });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: "evt-1" }));
  });

  it("échec de l'envoi à Inngest → 500, le webhook reste `received`", async () => {
    send.mockRejectedValue(new Error("Inngest indisponible"));
    expect((await post(qualified)).status).toBe(500);
    expect(repo.markWebhookEvent).not.toHaveBeenCalled();
  });

  it("event type hors liste → acquitté sans trace", async () => {
    setEnv({ CAL_EVENT_TYPE_IDS: "999" });
    expect(await (await post(qualified)).json()).toEqual({ status: "ignored" });
    expect(repo.insertWebhookEvent).not.toHaveBeenCalled();

    setEnv({ CAL_EVENT_TYPE_IDS: "999,1234567" });
    expect(await (await post(qualified)).json()).toEqual({ status: "dispatched" });
  });

  it("annulation et décalage → enregistrés puis transmis à Inngest", async () => {
    const cases = [
      ["cancelled", "BOOKING_CANCELLED", "cal/booking.cancelled", "fx-qualified-0001"],
      ["rescheduled", "BOOKING_RESCHEDULED", "cal/booking.rescheduled", "fx-qualified-0001-r1"],
    ] as const;
    for (const [fixture, trigger, name, uid] of cases) {
      send.mockClear();
      const body = readCalFixture(fixture);
      expect(await (await post(body)).json()).toEqual({ status: "dispatched" });
      expect(repo.insertWebhookEvent).toHaveBeenLastCalledWith(
        expect.objectContaining({ externalId: `${trigger}:${uid}`, triggerEvent: trigger, status: "received" }),
      );
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ name, id: "evt-1", data: { webhookEventId: "evt-1", calUid: uid } }));
    }
  });

  it("formulaire → enregistré puis transmis (cal/form.submitted), sans uid exigé ni filtre d'event type", async () => {
    // Changement de spec validé (phase 3) : FORM_SUBMITTED était enregistré `ignored`.
    setEnv({ CAL_EVENT_TYPE_IDS: "999" });
    const body = readCalFixture("formBudget");
    expect(await (await post(body)).json()).toEqual({ status: "dispatched" });
    expect(repo.insertWebhookEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        externalId: expect.stringMatching(/^FORM_SUBMITTED:sha256-[0-9a-f]{64}$/),
        triggerEvent: "FORM_SUBMITTED",
        status: "received",
      }),
    );
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ name: "cal/form.submitted", id: "evt-1", data: { webhookEventId: "evt-1" } }),
    );
    expect(repo.markWebhookEvent).toHaveBeenCalledWith("evt-1", { status: "dispatched" });
  });

  it("formulaire : identifiant de réponse transmis → clé de dédoublonnage ; autre formulaire que CAL_ROUTING_FORM_ID → sans trace", async () => {
    const json = JSON.parse(readCalFixture("formBudget")) as { payload: Record<string, unknown> };
    json.payload.responseId = 314;
    await post(JSON.stringify(json));
    expect(repo.insertWebhookEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ externalId: "FORM_SUBMITTED:response-314" }),
    );

    vi.clearAllMocks();
    setEnv({ CAL_ROUTING_FORM_ID: "autre-formulaire" });
    expect(await (await post(readCalFixture("formBudget"))).json()).toEqual({ status: "ignored" });
    expect(repo.insertWebhookEvent).not.toHaveBeenCalled();
    setEnv({ CAL_ROUTING_FORM_ID: "fx-routing-form-0001" });
    expect(await (await post(readCalFixture("formBudget"))).json()).toEqual({ status: "dispatched" });
  });

  it("event caché « Rendez-vous direct » accepté même hors CAL_EVENT_TYPE_IDS", async () => {
    setEnv({ CAL_EVENT_TYPE_IDS: "999", CAL_DIRECT_EVENT_TYPE_ID: "7654321" });
    expect(await (await post(readCalFixture("direct"))).json()).toEqual({ status: "dispatched" });
    expect(await (await post(qualified)).json()).toEqual({ status: "ignored" });
  });

  it("réservation sans uid → 400", async () => {
    const json = JSON.parse(qualified) as { payload: Record<string, unknown> };
    delete json.payload.uid;
    expect((await post(JSON.stringify(json))).status).toBe(400);
  });

  it("déclencheur inconnu (PING…) → 200 sans trace ; JSON invalide → 400", async () => {
    expect(await (await post(JSON.stringify({ triggerEvent: "PING", payload: {} }))).json()).toEqual({
      status: "ignored",
    });
    expect((await post("pas du json")).status).toBe(400);
    expect(repo.insertWebhookEvent).not.toHaveBeenCalled();
  });
});
