import { describe, expect, it } from "vitest";
import { signCalPayload, verifyCalSignature } from "./signature";

const secret = "whsec_test";
const body = '{"triggerEvent":"BOOKING_REQUESTED","payload":{"uid":"abc"}}';

describe("signature des webhooks Cal.com", () => {
  it("accepte la signature du corps brut", () => {
    const signature = signCalPayload(body, secret);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyCalSignature(body, signature, secret)).toBe(true);
    expect(verifyCalSignature(body, signature.toUpperCase(), secret)).toBe(true);
  });

  it("rejette un corps modifié, un autre secret, une signature absente ou malformée", () => {
    const signature = signCalPayload(body, secret);
    expect(verifyCalSignature(`${body} `, signature, secret)).toBe(false);
    expect(verifyCalSignature(body, signature, "autre")).toBe(false);
    expect(verifyCalSignature(body, null, secret)).toBe(false);
    expect(verifyCalSignature(body, "", secret)).toBe(false);
    expect(verifyCalSignature(body, "zz", secret)).toBe(false);
    expect(verifyCalSignature(body, `${signature.slice(0, -2)}zz`, secret)).toBe(false);
  });
});
