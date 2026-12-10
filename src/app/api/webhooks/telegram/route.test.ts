import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/lib/env";

const repo = vi.hoisted(() => ({
  insertWebhookEvent: vi.fn(),
  findWebhookEvent: vi.fn(),
  markWebhookEvent: vi.fn(),
  resolveReview: vi.fn(),
  recordAttendance: vi.fn(),
}));
const send = vi.hoisted(() => vi.fn());
const telegram = vi.hoisted(() => ({ answerCallbackQuery: vi.fn() }));

vi.mock("@/lib/db/repo", () => repo);
vi.mock("@/lib/inngest/client", () => ({ inngest: { send } }));
vi.mock("@/lib/telegram/api", () => ({ getTelegramApi: () => telegram }));

const { POST } = await import("./route");

const SECRET = "s3cret_telegram";
const CHAT = "424242";
const PROMPT = "0b6f3c1e-6d3f-4a0e-9c2b-7f1e2d3c4b5a";
const ENV = {
  APP_URL: "http://localhost:3000",
  SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_SERVICE_ROLE_KEY: "service-role",
  TOKEN_SECRET: "x".repeat(32),
  CAL_WEBHOOK_SECRET: "whsec",
  CAL_API_MODE: "fake",
  ANALYZER_MODE: "fake",
  EMAIL_TRANSPORT: "smtp",
  EMAIL_FROM: "Scout <scout@localhost>",
  TELEGRAM_MODE: "fake",
  TELEGRAM_WEBHOOK_SECRET: SECRET,
  TELEGRAM_CHAT_ID: CHAT,
};
const saved = { ...process.env };

function click(options: { id?: string; chat?: number; data?: string } = {}) {
  const chat = options.chat ?? Number(CHAT);
  return JSON.stringify({
    update_id: 1,
    callback_query: {
      id: options.id ?? "cbq-1",
      from: { id: chat },
      message: { message_id: 900, chat: { id: chat } },
      data: options.data ?? `rv:a:${PROMPT}`,
    },
  });
}

function post(body: string, secret: string | null = SECRET) {
  const headers = new Headers({ "content-type": "application/json" });
  if (secret !== null) headers.set("x-telegram-bot-api-secret-token", secret);
  return POST(new NextRequest("http://localhost:3000/api/webhooks/telegram", { method: "POST", body, headers }));
}

describe("POST /api/webhooks/telegram", () => {
  beforeEach(() => {
    process.env = { ...saved, ...ENV };
    resetEnvCache();
    vi.clearAllMocks();
    repo.insertWebhookEvent.mockResolvedValue({ id: "evt-1", status: "received" });
    repo.resolveReview.mockResolvedValue({ outcome: "resolved", resolution: "accepted", inquiryId: "inq-1", bookingId: "b-1" });
    send.mockResolvedValue({ ids: ["x"] });
  });

  afterAll(() => {
    process.env = saved;
    resetEnvCache();
  });

  it("sans le bon secret → 401, rien n'est enregistré", async () => {
    expect((await post(click(), null)).status).toBe(401);
    expect((await post(click(), "mauvais")).status).toBe(401);
    expect((await post(click(), `${SECRET}x`)).status).toBe(401);
    expect(repo.insertWebhookEvent).not.toHaveBeenCalled();
    expect(repo.resolveReview).not.toHaveBeenCalled();
  });

  it("clic d'une autre discussion → ignoré", async () => {
    const response = await post(click({ chat: 999 }));
    expect(await response.json()).toEqual({ status: "ignored" });
    expect(repo.resolveReview).not.toHaveBeenCalled();
  });

  it("Accepter → avis résolu, clic acquitté, minuteur arrêté et demande réconciliée", async () => {
    const response = await post(click());
    expect(await response.json()).toEqual({ status: "resolved" });
    expect(repo.insertWebhookEvent).toHaveBeenCalledWith(
      expect.objectContaining({ source: "telegram", externalId: "callback_query:cbq-1", status: "received" }),
    );
    expect(repo.resolveReview).toHaveBeenCalledWith(PROMPT, "accepted");
    expect(telegram.answerCallbackQuery).toHaveBeenCalledWith("cbq-1", "C'est noté");
    expect(send).toHaveBeenCalledWith([
      expect.objectContaining({ name: "scout/review.answered", data: { promptId: PROMPT, inquiryId: "inq-1" } }),
      expect.objectContaining({ name: "scout/inquiry.changed", data: { inquiryId: "inq-1" } }),
    ]);
    expect(repo.markWebhookEvent).toHaveBeenCalledWith("evt-1", { status: "dispatched", processed: true });
  });

  it("Absent → présence enregistrée, clic acquitté, demande réconciliée (email et message)", async () => {
    repo.recordAttendance.mockResolvedValue({ outcome: "recorded", attendance: "absent", inquiryId: "inq-1", bookingId: "b-1" });
    const response = await post(click({ id: "cbq-at", data: `at:a:${PROMPT}` }));
    expect(await response.json()).toEqual({ status: "recorded" });
    expect(repo.recordAttendance).toHaveBeenCalledWith(PROMPT, "absent");
    expect(repo.resolveReview).not.toHaveBeenCalled();
    expect(telegram.answerCallbackQuery).toHaveBeenCalledWith("cbq-at", "C'est noté");
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ name: "scout/inquiry.changed", data: { inquiryId: "inq-1" } }));
    expect(repo.markWebhookEvent).toHaveBeenCalledWith("evt-1", { status: "dispatched", processed: true });
  });

  it("présence déjà renseignée → « Déjà traité », sans effet ; réservation fermée → dit", async () => {
    repo.recordAttendance.mockResolvedValue({ outcome: "already_recorded", attendance: "absent", inquiryId: "inq-1", bookingId: "b-1" });
    expect(await (await post(click({ id: "cbq-at2", data: `at:p:${PROMPT}` }))).json()).toEqual({ status: "already_recorded" });
    expect(repo.recordAttendance).toHaveBeenCalledWith(PROMPT, "relevant");
    expect(telegram.answerCallbackQuery).toHaveBeenCalledWith("cbq-at2", "Déjà traité");
    expect(send).not.toHaveBeenCalled();

    repo.recordAttendance.mockResolvedValue({ outcome: "cancelled", attendance: null, inquiryId: "inq-1", bookingId: "b-1" });
    await post(click({ id: "cbq-at3", data: `at:n:${PROMPT}` }));
    expect(repo.recordAttendance).toHaveBeenLastCalledWith(PROMPT, "not_relevant");
    expect(telegram.answerCallbackQuery).toHaveBeenCalledWith("cbq-at3", "Réservation annulée ou décalée entre-temps");
    expect(send).not.toHaveBeenCalled();
  });

  it("Refuser → résolu en refus", async () => {
    await post(click({ data: `rv:r:${PROMPT}` }));
    expect(repo.resolveReview).toHaveBeenCalledWith(PROMPT, "refused");
  });

  it("second clic → « Déjà traité », sans effet", async () => {
    repo.resolveReview.mockResolvedValue({ outcome: "already_resolved", resolution: "accepted", inquiryId: "inq-1", bookingId: "b-1" });
    const response = await post(click({ id: "cbq-2", data: `rv:r:${PROMPT}` }));
    expect(await response.json()).toEqual({ status: "already_resolved" });
    expect(telegram.answerCallbackQuery).toHaveBeenCalledWith("cbq-2", "Déjà traité");
    expect(send).not.toHaveBeenCalled();
  });

  it("clic rejoué par Telegram, déjà traité → dédoublonné", async () => {
    repo.insertWebhookEvent.mockResolvedValue(null);
    repo.findWebhookEvent.mockResolvedValue({ id: "evt-1", status: "dispatched" });
    expect(await (await post(click())).json()).toEqual({ status: "duplicate" });
    expect(repo.findWebhookEvent).toHaveBeenCalledWith("callback_query:cbq-1", "telegram");
    expect(repo.resolveReview).not.toHaveBeenCalled();
  });

  it("clic rejoué après un envoi en échec → retraité, événements renvoyés", async () => {
    repo.insertWebhookEvent.mockResolvedValue(null);
    repo.findWebhookEvent.mockResolvedValue({ id: "evt-1", status: "received" });
    repo.resolveReview.mockResolvedValue({ outcome: "already_resolved", resolution: "accepted", inquiryId: "inq-1", bookingId: "b-1" });
    await post(click());
    expect(send).toHaveBeenCalledTimes(1);
    expect(repo.markWebhookEvent).toHaveBeenCalledWith("evt-1", { status: "dispatched", processed: true });
  });

  it("échec de l'envoi à Inngest → 500 pour que Telegram réessaie, clic non marqué", async () => {
    send.mockRejectedValue(new Error("Inngest indisponible"));
    expect((await post(click())).status).toBe(500);
    expect(repo.markWebhookEvent).not.toHaveBeenCalled();
  });

  it("acquittement impossible → sans conséquence", async () => {
    telegram.answerCallbackQuery.mockRejectedValue(new Error("query is too old"));
    expect((await post(click())).status).toBe(200);
    expect(send).toHaveBeenCalled();
  });

  it("mise à jour sans clic, bouton inconnu ou JSON invalide", async () => {
    expect(await (await post(JSON.stringify({ update_id: 2, message: { text: "bonjour" } }))).json()).toEqual({
      status: "ignored",
    });
    expect(await (await post(click({ data: "autre" }))).json()).toEqual({ status: "ignored" });
    expect(telegram.answerCallbackQuery).toHaveBeenCalledWith("cbq-1", "Action inconnue");
    expect((await post("pas du json")).status).toBe(400);
    expect(repo.resolveReview).not.toHaveBeenCalled();
  });
});
