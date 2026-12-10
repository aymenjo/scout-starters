import { describe, expect, it } from "vitest";
import { signToken, verifyToken } from "./tokens";

const secret = "s".repeat(48);
const now = new Date("2026-11-10T10:00:00Z");
const later = new Date("2026-12-10T10:00:00Z");

function token(overrides: Partial<{ subject: string; expiresAt: Date }> = {}) {
  return signToken({ purpose: "unsubscribe", subject: "prospect-1", expiresAt: later, ...overrides }, secret);
}

describe("jetons signés", () => {
  it("vérifie un jeton valide et rend le sujet", () => {
    expect(verifyToken(token(), { purpose: "unsubscribe", secret, now })).toEqual({ ok: true, subject: "prospect-1" });
  });

  it("produit un jeton sûr pour une URL", () => {
    expect(token()).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it("refuse un jeton signé avec un autre secret", () => {
    const forged = signToken({ purpose: "unsubscribe", subject: "prospect-1", expiresAt: later }, "x".repeat(48));
    expect(verifyToken(forged, { purpose: "unsubscribe", secret, now })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("refuse un payload modifié", () => {
    const [, signature] = token().split(".");
    const tampered = Buffer.from(JSON.stringify({ p: "unsubscribe", s: "prospect-2", e: 9999999999 })).toString("base64url");
    expect(verifyToken(`${tampered}.${signature}`, { purpose: "unsubscribe", secret, now }).ok).toBe(false);
  });

  it("refuse un jeton expiré", () => {
    const expired = token({ expiresAt: new Date("2026-11-10T09:59:59Z") });
    expect(verifyToken(expired, { purpose: "unsubscribe", secret, now })).toEqual({ ok: false, reason: "expired" });
  });

  it("refuse une autre finalité", () => {
    const other = verifyToken(token(), { purpose: "other" as "unsubscribe", secret, now });
    expect(other).toEqual({ ok: false, reason: "wrong_purpose" });
  });

  it.each([null, "", "abc", "a.b.c", ".sig", "payload."])("refuse un jeton malformé : %s", (value) => {
    expect(verifyToken(value, { purpose: "unsubscribe", secret, now }).ok).toBe(false);
  });
});
