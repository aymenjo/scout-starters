import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signature des webhooks Cal.com : HMAC-SHA256 du corps brut avec le secret
 * du webhook, en hexadécimal, dans l'en-tête `x-cal-signature-256`.
 */
export const CAL_SIGNATURE_HEADER = "x-cal-signature-256";

export function signCalPayload(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

/** Vérification en temps constant ; toute signature absente ou malformée est rejetée. */
export function verifyCalSignature(rawBody: string, signature: string | null | undefined, secret: string): boolean {
  if (!signature) return false;
  const hex = signature.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  return timingSafeEqual(Buffer.from(hex, "hex"), expected);
}
