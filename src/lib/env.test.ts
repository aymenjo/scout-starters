import { describe, expect, it } from "vitest";
import { allowedEventTypeIds, DEV_TELEGRAM_CHAT_ID, DEV_TELEGRAM_WEBHOOK_SECRET, parseEnv, reviewTimings } from "./env";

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
  TELEGRAM_MODE: "fake",
};

const telegramLive = {
  TELEGRAM_MODE: "live",
  TELEGRAM_BOT_TOKEN: "123:abc",
  TELEGRAM_CHAT_ID: "424242",
  TELEGRAM_WEBHOOK_SECRET: "s3cret_token-1",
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

  it("refuse les simulations, l'absence d'event types et les durées de dev en production", () => {
    let message = "";
    try {
      parseEnv({ ...base, VERCEL_ENV: "production", REVIEW_TIMEOUT_MINUTES: "3", REVIEW_RELAUNCH_MINUTES: "1" });
    } catch (error) {
      message = (error as Error).message;
    }
    for (const key of [
      "CAL_API_MODE",
      "ANALYZER_MODE",
      "EMAIL_TRANSPORT",
      "TELEGRAM_MODE",
      "CAL_EVENT_TYPE_IDS",
      "REVIEW_TIMEOUT_MINUTES",
      "REVIEW_RELAUNCH_MINUTES",
    ]) {
      expect(message).toContain(key);
    }
  });

  it("Telegram live : jeton, discussion et secret obligatoires, secret au bon format", () => {
    expect(() => parseEnv({ ...base, TELEGRAM_MODE: "live" })).toThrow(/TELEGRAM_BOT_TOKEN.*TELEGRAM_CHAT_ID.*TELEGRAM_WEBHOOK_SECRET/);
    expect(parseEnv({ ...base, ...telegramLive }).TELEGRAM_WEBHOOK_SECRET).toBe("s3cret_token-1");
    expect(() => parseEnv({ ...base, ...telegramLive, TELEGRAM_WEBHOOK_SECRET: "avec espace" })).toThrow(
      /TELEGRAM_WEBHOOK_SECRET/,
    );
    expect(() => parseEnv({ ...base, ...telegramLive, TELEGRAM_CHAT_ID: "@consultant" })).toThrow(/TELEGRAM_CHAT_ID/);
  });

  it("Telegram fake : valeurs de dev par défaut", () => {
    const env = parseEnv(base);
    expect(env.TELEGRAM_WEBHOOK_SECRET).toBe(DEV_TELEGRAM_WEBHOOK_SECRET);
    expect(env.TELEGRAM_CHAT_ID).toBe(DEV_TELEGRAM_CHAT_ID);
  });

  it("durées du doute : 24 h et 4 h par défaut, réglables en dev", () => {
    expect(reviewTimings(parseEnv(base))).toEqual({ timeoutMs: 24 * 3_600_000, relaunchMs: 4 * 3_600_000 });
    expect(reviewTimings(parseEnv({ ...base, REVIEW_TIMEOUT_MINUTES: "3", REVIEW_RELAUNCH_MINUTES: "1" }))).toEqual({
      timeoutMs: 180_000,
      relaunchMs: 60_000,
    });
    expect(() => parseEnv({ ...base, REVIEW_TIMEOUT_MINUTES: "-1" })).toThrow(/REVIEW_TIMEOUT_MINUTES/);
  });

  it("ne divulgue jamais les valeurs dans le message d'erreur", () => {
    expect(() => parseEnv({ ...base, TOKEN_SECRET: "trop-court-secret" })).toThrow(/TOKEN_SECRET/);
    expect(() => parseEnv({ ...base, TOKEN_SECRET: "trop-court-secret" })).not.toThrow(/trop-court-secret/);
  });

  it("phase 3 : event direct et fiche obligatoires en production", () => {
    let message = "";
    try {
      parseEnv({ ...base, VERCEL_ENV: "production", ANALYZER_MODE: "live", ANTHROPIC_API_KEY: "sk", BRIEF_MODE: "fake" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("CAL_DIRECT_EVENT_TYPE_ID");
    expect(message).toContain("BRIEF_MODE");
    expect(message).not.toContain("ANALYZER_MODE");
  });

  it("BRIEF_MODE suit ANALYZER_MODE par défaut ; live exige la clé Claude", () => {
    expect(parseEnv(base).BRIEF_MODE).toBe("fake");
    expect(parseEnv({ ...base, ANALYZER_MODE: "live", ANTHROPIC_API_KEY: "sk" }).BRIEF_MODE).toBe("live");
    expect(parseEnv({ ...base, ANALYZER_MODE: "live", ANTHROPIC_API_KEY: "sk", BRIEF_MODE: "fake" }).BRIEF_MODE).toBe("fake");
    expect(() => parseEnv({ ...base, BRIEF_MODE: "live" })).toThrow(/ANTHROPIC_API_KEY/);
  });

  it("event types acceptés : la liste plus l'event direct ; liste vide → aucun filtre", () => {
    expect(allowedEventTypeIds(parseEnv({ ...base, CAL_EVENT_TYPE_IDS: "12", CAL_DIRECT_EVENT_TYPE_ID: "99" }))).toEqual(["12", "99"]);
    expect(allowedEventTypeIds(parseEnv({ ...base, CAL_EVENT_TYPE_IDS: "12,99", CAL_DIRECT_EVENT_TYPE_ID: "99" }))).toEqual(["12", "99"]);
    expect(allowedEventTypeIds(parseEnv({ ...base, CAL_DIRECT_EVENT_TYPE_ID: "99" }))).toEqual([]);
  });
});
