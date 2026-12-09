import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/lib/env";
import { signToken } from "@/lib/tokens";

const repo = vi.hoisted(() => ({ unsubscribeProspect: vi.fn() }));
const send = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db/repo", () => repo);
vi.mock("@/lib/inngest/client", () => ({ inngest: { send } }));

const { GET, POST } = await import("./route");

const SECRET = "x".repeat(32);
const ENV = {
  APP_URL: "http://localhost:3000",
  SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_SERVICE_ROLE_KEY: "service-role",
  TOKEN_SECRET: SECRET,
  CAL_WEBHOOK_SECRET: "whsec",
  CAL_API_MODE: "fake",
  ANALYZER_MODE: "fake",
  EMAIL_TRANSPORT: "smtp",
  EMAIL_FROM: "Scout <scout@localhost>",
  TELEGRAM_MODE: "fake",
};
const saved = { ...process.env };

const token = signToken({ purpose: "unsubscribe", subject: "pros-1", expiresAt: new Date(Date.now() + 86_400_000) }, SECRET);
const url = (t: string) => `http://localhost:3000/api/desinscription?t=${encodeURIComponent(t)}`;

describe("/api/desinscription", () => {
  beforeEach(() => {
    process.env = { ...saved, ...ENV };
    resetEnvCache();
    vi.clearAllMocks();
    repo.unsubscribeProspect.mockResolvedValue("unsubscribed");
    send.mockResolvedValue({ ids: ["x"] });
  });

  afterAll(() => {
    process.env = saved;
    resetEnvCache();
  });

  it("première désinscription → événement envoyé avant la réponse", async () => {
    let sentBeforeResponse = false;
    send.mockImplementation(async () => {
      sentBeforeResponse = true;
      return { ids: ["x"] };
    });
    const response = await GET(new NextRequest(url(token)));
    expect(sentBeforeResponse).toBe(true);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("C&#39;est noté");
    expect(repo.unsubscribeProspect).toHaveBeenCalledWith("pros-1");
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ name: "scout/prospect.opted_out", data: { prospectId: "pros-1" }, id: "opted_out:pros-1" }),
    );
  });

  it("déjà désinscrit → « C'est noté », sans nouvel événement", async () => {
    repo.unsubscribeProspect.mockResolvedValue("already_unsubscribed");
    const response = await POST(new NextRequest(url(token), { method: "POST" }));
    expect(await response.text()).toBe("C'est noté");
    expect(send).not.toHaveBeenCalled();
  });

  it("événement impossible à envoyer → la désinscription vaut quand même (la base fait foi)", async () => {
    send.mockRejectedValue(new Error("Inngest indisponible"));
    expect((await GET(new NextRequest(url(token)))).status).toBe(200);
  });

  it("jeton invalide → 400, rien n'est fait", async () => {
    expect((await GET(new NextRequest(url("faux.jeton")))).status).toBe(400);
    expect(repo.unsubscribeProspect).not.toHaveBeenCalled();
  });
});
