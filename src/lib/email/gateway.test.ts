import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsultantConfig } from "@/config/consultant";
import type { EmailRefusalReason } from "@/lib/domain/types";
import { verifyToken } from "@/lib/tokens";
import { createGateway, type EmailRecord, type EmailStore, type Recipient, type SendParams } from "./gateway";
import { p } from "./layout";
import { PermanentEmailError, type EmailTransport, type OutgoingEmail } from "./transports/types";

const consultant: ConsultantConfig = {
  name: "Camille Martin",
  title: "Fondatrice",
  email: "camille@exemple.fr",
  notificationEmail: "camille.notifications@exemple.fr",
  website: "https://exemple.fr",
  bookingUrl: "https://cal.com/exemple",
  directBookingUrl: "https://cal.com/exemple/direct",
  meetingTitle: "Appel découverte",
  freeResources: [],
};
const secret = "t".repeat(48);

class MemoryStore implements EmailStore {
  rows = new Map<string, EmailRecord & { key: string; provider?: string; error?: string }>();
  recipient: Recipient = {
    email: "jean@client.fr",
    name: "Jean Dupont",
    unsubscribedAt: null,
    consentAt: new Date("2026-11-10T08:00:00Z"),
  };
  private seq = 0;

  async insertPending(input: Parameters<EmailStore["insertPending"]>[0]) {
    if ([...this.rows.values()].some((row) => row.key === input.idempotencyKey)) return null;
    const row = {
      id: `email-${++this.seq}`,
      key: input.idempotencyKey,
      kind: input.kind,
      recipient: input.recipient,
      prospectId: input.prospectId,
      status: "pending" as const,
      refusalReason: null,
      attempts: 0,
      createdAt: new Date("2026-11-10T09:00:00Z"),
    };
    this.rows.set(row.id, row);
    return { ...row };
  }
  async findByKey(key: string) {
    const row = [...this.rows.values()].find((r) => r.key === key);
    return row ? { ...row } : null;
  }
  async getRecipient() {
    return this.recipient;
  }
  async markRefused(id: string, reason: EmailRefusalReason) {
    Object.assign(this.rows.get(id)!, { status: "refused", refusalReason: reason });
  }
  async markSent(id: string, info: { provider: string; attempts: number }) {
    Object.assign(this.rows.get(id)!, { status: "sent", provider: info.provider, attempts: info.attempts });
  }
  async markFailed(id: string, info: { error: string; attempts: number }) {
    Object.assign(this.rows.get(id)!, { status: "failed", error: info.error, attempts: info.attempts });
  }
  async markRejected(id: string, info: { error: string; attempts: number }) {
    Object.assign(this.rows.get(id)!, { status: "rejected", error: info.error, attempts: info.attempts });
  }
}

function fakeTransport() {
  const sent: OutgoingEmail[] = [];
  const transport: EmailTransport & { fail: boolean; reject: boolean } = {
    name: "smtp",
    fail: false,
    reject: false,
    async send(email) {
      if (transport.reject) throw new PermanentEmailError("Resend a refusé l'envoi : validation_error (403)");
      if (transport.fail) throw new Error("SMTP indisponible");
      sent.push(email);
      return { messageId: `msg-${sent.length}` };
    },
  };
  return { transport, sent };
}

const params: SendParams = {
  kind: "booking_confirmed",
  idempotencyKey: "verdict:inq-1",
  prospectId: "prospect-1",
  inquiryId: "inq-1",
  render: (ctx) => ({ subject: "Sujet", greeting: `Bonjour ${ctx.prospect.name},`, blocks: [p("Corps")] }),
  attachments: (ctx) => [{ filename: "invitation.ics", content: `DTSTAMP:${ctx.issuedAt.toISOString()}`, contentType: "text/calendar" }],
};

describe("passerelle d'envoi", () => {
  let store: MemoryStore;
  let transport: ReturnType<typeof fakeTransport>;
  let gateway: ReturnType<typeof createGateway>;

  function build(production = false, config = consultant) {
    return createGateway({
      store,
      transport: transport.transport,
      from: "Camille <camille@exemple.fr>",
      appUrl: "https://scout.exemple.fr",
      tokenSecret: secret,
      production,
      consultant: config,
    });
  }

  beforeEach(() => {
    store = new MemoryStore();
    transport = fakeTransport();
    gateway = build();
  });

  it("refuse une clé vide", async () => {
    await expect(gateway.send({ ...params, idempotencyKey: "  " })).rejects.toThrow(/clé d'idempotence/);
    expect(store.rows.size).toBe(0);
  });

  it("envoie avec les en-têtes List-Unsubscribe, le lien et les pièces jointes", async () => {
    const result = await gateway.send(params);
    expect(result).toMatchObject({ status: "sent", messageId: "msg-1" });
    const [email] = transport.sent;
    expect(email?.to).toBe("jean@client.fr");
    expect(email?.replyTo).toBe("camille@exemple.fr");
    expect(email?.idempotencyKey).toBe("verdict:inq-1");
    expect(email?.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    const header = email?.headers["List-Unsubscribe"] ?? "";
    expect(header).toMatch(/^<https:\/\/scout\.exemple\.fr\/api\/desinscription\?t=[^>]+>$/);
    const url = header.slice(1, -1);
    expect(email?.html).toContain(url);
    expect(email?.text).toContain(url);
    const token = new URL(url).searchParams.get("t");
    expect(verifyToken(token, { purpose: "unsubscribe", secret, now: new Date("2026-11-11T00:00:00Z") })).toEqual({
      ok: true,
      subject: "prospect-1",
    });
    expect(email?.attachments).toEqual([
      { filename: "invitation.ics", content: "DTSTAMP:2026-11-10T09:00:00.000Z", contentType: "text/calendar" },
    ]);
    expect(store.rows.get("email-1")).toMatchObject({ status: "sent", attempts: 1, provider: "smtp" });
  });

  it("ne renvoie pas un email déjà envoyé (doublon)", async () => {
    await gateway.send(params);
    expect(await gateway.send(params)).toEqual({ status: "duplicate", emailId: "email-1" });
    expect(transport.sent).toHaveLength(1);
  });

  it("refuse après une désinscription, et le refus est stable", async () => {
    store.recipient = { ...store.recipient, unsubscribedAt: new Date() };
    expect(await gateway.send(params)).toMatchObject({ status: "refused", reason: "unsubscribed" });
    store.recipient = { ...store.recipient, unsubscribedAt: null };
    expect(await gateway.send(params)).toMatchObject({ status: "refused", reason: "unsubscribed" });
    expect(transport.sent).toHaveLength(0);
  });

  it("refuse sans consentement", async () => {
    store.recipient = { ...store.recipient, consentAt: null };
    expect(await gateway.send(params)).toMatchObject({ status: "refused", reason: "no_consent" });
    expect(transport.sent).toHaveLength(0);
  });

  it("vérifie la désinscription avant le consentement", async () => {
    store.recipient = { ...store.recipient, consentAt: null, unsubscribedAt: new Date() };
    expect(await gateway.send(params)).toMatchObject({ reason: "unsubscribed" });
  });

  it("refuse en prod tant que la config du consultant contient des placeholders", async () => {
    const prodGateway = build(true, { ...consultant, name: "A_REMPLACER" });
    expect(await prodGateway.send(params)).toMatchObject({ status: "refused", reason: "placeholder_config" });
    expect(transport.sent).toHaveLength(0);
  });

  it("envoie hors prod malgré les placeholders", async () => {
    const devGateway = build(false, { ...consultant, name: "A_REMPLACER" });
    expect(await devGateway.send(params)).toMatchObject({ status: "sent" });
  });

  it("marque l'échec du transport, relance l'exception, puis réessaie avec la même clé", async () => {
    transport.transport.fail = true;
    await expect(gateway.send(params)).rejects.toThrow("SMTP indisponible");
    expect(store.rows.get("email-1")).toMatchObject({ status: "failed", attempts: 1, error: "SMTP indisponible" });

    transport.transport.fail = false;
    expect(await gateway.send(params)).toMatchObject({ status: "sent", emailId: "email-1" });
    expect(store.rows.get("email-1")).toMatchObject({ status: "sent", attempts: 2 });
    expect(transport.sent).toHaveLength(1);
  });

  it("rejet définitif du fournisseur → `rejected` sans exception, et définitif", async () => {
    transport.transport.reject = true;
    expect(await gateway.send(params)).toEqual({ status: "rejected", emailId: "email-1" });
    expect(store.rows.get("email-1")).toMatchObject({ status: "rejected", attempts: 1, error: expect.stringContaining("validation_error") });

    // Rappelée avec la même clé, la passerelle ne retente pas l'envoi.
    transport.transport.reject = false;
    expect(await gateway.send(params)).toEqual({ status: "rejected", emailId: "email-1" });
    expect(transport.sent).toHaveLength(0);
    expect(store.rows.get("email-1")).toMatchObject({ status: "rejected", attempts: 1 });
  });

  it("produit exactement le même email d'un essai à l'autre (idempotence côté Resend)", async () => {
    const send = vi
      .fn<EmailTransport["send"]>()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({ messageId: "re_1" });
    const retrying = createGateway({
      store,
      transport: { name: "resend", send },
      from: "Camille <camille@exemple.fr>",
      appUrl: "https://scout.exemple.fr",
      tokenSecret: secret,
      production: false,
      consultant,
    });
    await expect(retrying.send(params)).rejects.toThrow("timeout");
    await retrying.send(params);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0]).toEqual(send.mock.calls[0]?.[0]);
  });

  it("reprend une ligne restée en pending", async () => {
    await store.insertPending({
      kind: "booking_confirmed",
      idempotencyKey: params.idempotencyKey,
      recipient: "prospect",
      prospectId: "prospect-1",
      inquiryId: "inq-1",
      bookingId: null,
    });
    expect(await gateway.send(params)).toMatchObject({ status: "sent", emailId: "email-1" });
  });

  it("refuse une clé réutilisée pour un autre email", async () => {
    await gateway.send(params);
    await expect(gateway.send({ ...params, kind: "booking_declined" })).rejects.toThrow(/autre email/);
  });

  describe("destinataire consultant", () => {
    const brief: SendParams = {
      recipient: "consultant",
      kind: "consultant_brief",
      idempotencyKey: "brief:b-1",
      bookingId: "b-1",
      render: (ctx) => ({ subject: "Fiche", greeting: "", blocks: [p(`Préparée le ${ctx.issuedAt.toISOString()}`)] }),
    };

    it("vers l'adresse de notification, sans consentement, sans lien de désinscription ni signature", async () => {
      store.recipient = { ...store.recipient, consentAt: null, unsubscribedAt: new Date() };
      expect(await gateway.send(brief)).toMatchObject({ status: "sent" });
      const [email] = transport.sent;
      expect(email?.to).toBe("camille.notifications@exemple.fr");
      expect(email?.replyTo).toBeUndefined();
      expect(email?.headers).toEqual({});
      expect(email?.text).toContain("Préparée le 2026-11-10T09:00:00.000Z");
      expect(email?.text).not.toContain("desinscription");
      expect(email?.text).not.toContain("Ne plus être contacté");
      expect(email?.text).not.toContain("Bien à vous");
      expect(store.rows.get("email-1")).toMatchObject({ recipient: "consultant", prospectId: null, status: "sent" });
    });

    it("idempotent comme les autres : un seul envoi par clé", async () => {
      await gateway.send(brief);
      expect(await gateway.send(brief)).toEqual({ status: "duplicate", emailId: "email-1" });
      expect(transport.sent).toHaveLength(1);
    });

    it("garde des placeholders conservée en prod", async () => {
      const prodGateway = build(true, { ...consultant, notificationEmail: "A_REMPLACER" });
      expect(await prodGateway.send(brief)).toMatchObject({ status: "refused", reason: "placeholder_config" });
      expect(transport.sent).toHaveLength(0);
    });

    it("une clé du prospect ne sert pas à un email au consultant", async () => {
      await gateway.send({ ...params, kind: "consultant_brief", idempotencyKey: "brief:b-1" });
      await expect(gateway.send(brief)).rejects.toThrow(/autre email/);
    });
  });
});
