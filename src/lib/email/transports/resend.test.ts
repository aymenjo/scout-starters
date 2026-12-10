import { describe, expect, it, vi } from "vitest";
import { createResendTransport } from "./resend";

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

  it("lève une exception quand le SDK renvoie une erreur", async () => {
    const send = vi.fn(async () => ({ data: null, error: { name: "rate_limit_exceeded", message: "Trop de requêtes" } }));
    const transport = createResendTransport("re_key", { emails: { send } } as never);
    await expect(transport.send(email)).rejects.toThrow(/rate_limit_exceeded/);
  });
});
