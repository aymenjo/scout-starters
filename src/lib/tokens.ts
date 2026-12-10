import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Jetons d'action signés HMAC-SHA256 : `base64url(payload).base64url(hmac)`.
 * Le payload porte la finalité, le sujet et l'expiration ; un jeton émis pour
 * une finalité n'est jamais accepté pour une autre.
 */
export type TokenPurpose = "unsubscribe";

interface TokenPayload {
  /** Finalité */
  p: TokenPurpose;
  /** Sujet (ex. id du prospect) */
  s: string;
  /** Expiration, en secondes depuis l'epoch */
  e: number;
}

export type VerifyResult =
  | { ok: true; subject: string }
  | { ok: false; reason: "malformed" | "bad_signature" | "wrong_purpose" | "expired" };

/** Durée de validité des liens « ne plus être contacté » : 2 ans. */
export const UNSUBSCRIBE_TOKEN_TTL_MS = 2 * 365 * 24 * 60 * 60 * 1000;

function mac(data: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(data).digest();
}

export function signToken(
  input: { purpose: TokenPurpose; subject: string; expiresAt: Date },
  secret: string,
): string {
  const payload: TokenPayload = {
    p: input.purpose,
    s: input.subject,
    e: Math.floor(input.expiresAt.getTime() / 1000),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${mac(encoded, secret).toString("base64url")}`;
}

export function verifyToken(
  token: string | null | undefined,
  options: { purpose: TokenPurpose; secret: string; now?: Date },
): VerifyResult {
  if (!token) return { ok: false, reason: "malformed" };
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  const [encoded, signature] = parts as [string, string];

  const expected = mac(encoded, options.secret);
  const given = Buffer.from(signature, "base64url");
  // Comparaison en temps constant (longueurs égales exigées par timingSafeEqual).
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "bad_signature" };
  }

  let payload: Partial<TokenPayload>;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<TokenPayload>;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (typeof payload.s !== "string" || payload.s === "" || typeof payload.e !== "number") {
    return { ok: false, reason: "malformed" };
  }
  if (payload.p !== options.purpose) return { ok: false, reason: "wrong_purpose" };
  const now = options.now ?? new Date();
  if (payload.e * 1000 <= now.getTime()) return { ok: false, reason: "expired" };
  return { ok: true, subject: payload.s };
}
