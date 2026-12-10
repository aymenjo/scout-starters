import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

const base = {
  APP_URL: "http://localhost:3000/",
  SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_SERVICE_ROLE_KEY: "service-role",
  TOKEN_SECRET: "x".repeat(32),
  CAL_WEBHOOK_SECRET: "whsec",
  CAL_API_MODE: "fake",
  ANALYZER_MODE: "fake",
  EMAIL_TRANSPORT: "smtp",
  EMAIL_FROM: "Scout <scout@localhost>",
};

describe("parseEnv", () => {
  it("accepte un environnement local complet et applique les valeurs par défaut", () => {
    const env = parseEnv(base);
    expect(env.APP_URL).toBe("http://localhost:3000");
    expect(env.SMTP_PORT).toBe(54325);
    expect(env.CAL_API_VERSION).toBe("2026-02-25");
    expect(env.ANTHROPIC_MODEL).toBe("claude-opus-5-5");
    expect(env.CAL_EVENT_TYPE_IDS).toEqual([]);
  });

  it("découpe CAL_EVENT_TYPE_IDS", () => {
    expect(parseEnv({ ...base, CAL_EVENT_TYPE_IDS: " 12, 34 ,," }).CAL_EVENT_TYPE_IDS).toEqual(["12", "34"]);
  });

  it("exige les clés des modes live", () => {
    expect(() => parseEnv({ ...base, CAL_API_MODE: "live" })).toThrow(/CAL_API_KEY/);
    expect(() => parseEnv({ ...base, ANALYZER_MODE: "live", ANTHROPIC_API_KEY: "" })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => parseEnv({ ...base, EMAIL_TRANSPORT: "resend" })).toThrow(/RESEND_API_KEY/);
  });

  it("refuse les simulations et l'absence d'event types en production", () => {
    let message = "";
    try {
      parseEnv({ ...base, VERCEL_ENV: "production" });
    } catch (error) {
      message = (error as Error).message;
    }
    for (const key of ["CAL_API_MODE", "ANALYZER_MODE", "EMAIL_TRANSPORT", "CAL_EVENT_TYPE_IDS"]) {
      expect(message).toContain(key);
    }
  });

  it("ne divulgue jamais les valeurs dans le message d'erreur", () => {
    expect(() => parseEnv({ ...base, TOKEN_SECRET: "trop-court-secret" })).toThrow(/TOKEN_SECRET/);
    expect(() => parseEnv({ ...base, TOKEN_SECRET: "trop-court-secret" })).not.toThrow(/trop-court-secret/);
  });
});
