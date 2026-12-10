import { describe, expect, it, vi } from "vitest";
import { createResendTransport, isPermanentResendError } from "./resend";
import { PermanentEmailError } from "./types";

const email = {
  from: "Camille <camille@exemple.fr>",
  to: "jean@client.fr",
  replyTo: "camille@exemple.fr",
  subject: "Sujet",
  html: "<p>Corps</p>",
  text: "Corps",
  headers: { "List-Unsubscribe": "<https://x/api/desinscription?t=a.b>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  attachments: [{ filename: "invitation.ics", content: "BEGIN:VCALENDAR", contentType: "text/calendar" }],
  idempotencyKey: "verdict:inq-1",
};

describe("transport Resend", () => {
  it("met les en-têtes dans le 1er argument et la clé d'idempotence dans le 2nd", async () => {
    const send = vi.fn(async () => ({ data: { id: "re_123" }, error: null }));
    const transport = createResendTransport("re_key", { emails: { send } } as never);
    expect(await transport.send(email)).toEqual({ messageId: "re_123" });
    const [payload, options] = send.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(payload.headers).toEqual(email.headers);
    expect(payload.to).toEqual(["jean@client.fr"]);
    expect(options).toEqual({ idempotencyKey: "verdict:inq-1" });
    const [attachment] = payload.attachments as { content: Buffer; filename: string; contentType: string }[];
    expect(Buffer.isBuffer(attachment?.content)).toBe(true);
    expect(attachment?.content.toString("utf8")).toBe("BEGIN:VCALENDAR");
  });

  function failing(name: string, statusCode: number) {
    const send = vi.fn(async () => ({ data: null, error: { name, statusCode, message: "refus" } }));
    return createResendTransport("re_key", { emails: { send } } as never);
  }

  it("lève une exception réessayable sur 401, 429 et 5xx", async () => {
    for (const [name, status] of [
      ["missing_api_key", 401],
      ["rate_limit_exceeded", 429],
      ["internal_server_error", 500],
    ] as const) {
      const error = await failing(name, status).send(email).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(PermanentEmailError);
      expect((error as Error).message).toContain(name);
    }
  });

  it("lève PermanentEmailError sur un rejet définitif (validation_error, 422)", async () => {
    // Expéditeur de test vers une autre adresse que celle du compte.
    await expect(failing("validation_error", 403).send(email)).rejects.toBeInstanceOf(PermanentEmailError);
    await expect(failing("invalid_parameter", 422).send(email)).rejects.toBeInstanceOf(PermanentEmailError);
  });

  it("une clé API invalide (403) reste réessayable", () => {
    expect(isPermanentResendError({ name: "invalid_api_key", statusCode: 403 })).toBe(false);
    expect(isPermanentResendError({ name: "restricted_api_key", statusCode: 401 })).toBe(false);
  });
});
