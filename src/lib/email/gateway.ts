import { consultant as defaultConsultant, consultantPlaceholders, type ConsultantConfig } from "@/config/consultant";
import type { EmailKind, EmailRefusalReason, EmailStatus } from "@/lib/domain/types";
import { renderEmail, type EmailMessage } from "@/lib/email/layout";
import { PermanentEmailError, type EmailTransport } from "@/lib/email/transports/types";
import type { EmailAttachment, RenderContext } from "@/lib/email/types";
import { log } from "@/lib/log";
import { signToken, UNSUBSCRIBE_TOKEN_TTL_MS } from "@/lib/tokens";

/**
 * Passerelle d'envoi unique : tout email de Scout passe par ici.
 *
 * 1. Clé d'idempotence obligatoire ; une ligne outbound_emails par clé.
 * 2. Doublon : `sent` → duplicate ; `refused` ou `rejected` → même issue ;
 *    `pending` ou `failed` → nouvel essai avec la même clé.
 * 3. Refus, dans l'ordre : désinscription, consentement absent,
 *    placeholders en prod.
 * 4. Lien « Ne plus être contacté » (jeton signé) dans le corps et en-têtes
 *    List-Unsubscribe (RFC 8058).
 * 5. Transport, puis `sent`. Rejet définitif du fournisseur : `rejected`,
 *    sans exception (le parcours continue, jamais de nouvel essai). Autre
 *    échec : `failed` et l'exception remonte (l'étape Inngest réessaie).
 */

export interface EmailRecord {
  id: string;
  kind: EmailKind;
  prospectId: string;
  status: EmailStatus;
  refusalReason: EmailRefusalReason | null;
  attempts: number;
  createdAt: Date;
}

export interface Recipient {
  email: string;
  name: string | null;
  unsubscribedAt: Date | null;
  consentAt: Date | null;
}

export interface EmailStore {
  /** Insère la ligne en `pending` ; null si la clé existe déjà. */
  insertPending(input: {
    kind: EmailKind;
    idempotencyKey: string;
    prospectId: string;
    inquiryId: string;
  }): Promise<EmailRecord | null>;
  findByKey(idempotencyKey: string): Promise<EmailRecord | null>;
  getRecipient(prospectId: string, inquiryId: string): Promise<Recipient>;
  markRefused(id: string, reason: EmailRefusalReason): Promise<void>;
  markSent(id: string, info: { provider: string; messageId: string | null; attempts: number }): Promise<void>;
  markFailed(id: string, info: { error: string; attempts: number }): Promise<void>;
  markRejected(id: string, info: { error: string; attempts: number }): Promise<void>;
}

export interface GatewayDeps {
  store: EmailStore;
  transport: EmailTransport;
  from: string;
  appUrl: string;
  tokenSecret: string;
  production: boolean;
  consultant?: ConsultantConfig;
}

export interface SendParams {
  kind: EmailKind;
  idempotencyKey: string;
  prospectId: string;
  inquiryId: string;
  render: (ctx: RenderContext) => EmailMessage;
  attachments?: (ctx: RenderContext) => EmailAttachment[];
}

export type SendResult =
  | { status: "sent"; emailId: string; messageId: string | null }
  | { status: "duplicate"; emailId: string }
  | { status: "refused"; emailId: string; reason: EmailRefusalReason }
  | { status: "rejected"; emailId: string };

export function unsubscribeUrl(appUrl: string, token: string): string {
  return `${appUrl}/api/desinscription?t=${encodeURIComponent(token)}`;
}

export function createGateway(deps: GatewayDeps) {
  const consultant = deps.consultant ?? defaultConsultant;

  function refusalFor(recipient: Recipient): EmailRefusalReason | null {
    if (recipient.unsubscribedAt) return "unsubscribed";
    if (!recipient.consentAt) return "no_consent";
    if (deps.production && consultantPlaceholders(consultant).length > 0) return "placeholder_config";
    return null;
  }

  async function send(params: SendParams): Promise<SendResult> {
    const key = params.idempotencyKey?.trim();
    if (!key) throw new Error("Passerelle : clé d'idempotence obligatoire");

    let record = await deps.store.insertPending({
      kind: params.kind,
      idempotencyKey: key,
      prospectId: params.prospectId,
      inquiryId: params.inquiryId,
    });

    if (!record) {
      const existing = await deps.store.findByKey(key);
      if (!existing) throw new Error(`Passerelle : clé ${key} en conflit mais introuvable`);
      if (existing.kind !== params.kind || existing.prospectId !== params.prospectId) {
        throw new Error(`Passerelle : clé ${key} déjà utilisée pour un autre email`);
      }
      if (existing.status === "sent") {
        log.info("email.duplicate", { emailId: existing.id, key });
        return { status: "duplicate", emailId: existing.id };
      }
      if (existing.status === "refused") {
        const reason = existing.refusalReason ?? "no_consent";
        return { status: "refused", emailId: existing.id, reason };
      }
      if (existing.status === "rejected") return { status: "rejected", emailId: existing.id };
      record = existing; // pending ou failed : nouvel essai avec la même clé
    }

    const recipient = await deps.store.getRecipient(params.prospectId, params.inquiryId);
    const refusal = refusalFor(recipient);
    if (refusal) {
      await deps.store.markRefused(record.id, refusal);
      log.info("email.refused", { emailId: record.id, key, reason: refusal });
      return { status: "refused", emailId: record.id, reason: refusal };
    }

    // Tout dérive de createdAt : un nouvel essai produit exactement le même email.
    const ctx: RenderContext = {
      prospect: { name: recipient.name, email: recipient.email },
      consultant,
      issuedAt: record.createdAt,
    };
    const token = signToken(
      {
        purpose: "unsubscribe",
        subject: params.prospectId,
        expiresAt: new Date(record.createdAt.getTime() + UNSUBSCRIBE_TOKEN_TTL_MS),
      },
      deps.tokenSecret,
    );
    const link = unsubscribeUrl(deps.appUrl, token);
    const rendered = renderEmail(params.render(ctx), { consultant, unsubscribeUrl: link });
    const attempts = record.attempts + 1;

    let messageId: string | null;
    try {
      ({ messageId } = await deps.transport.send({
        from: deps.from,
        to: recipient.email,
        replyTo: consultantPlaceholders(consultant).includes("consultant.email") ? undefined : consultant.email,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        headers: {
          "List-Unsubscribe": `<${link}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        attachments: params.attachments?.(ctx) ?? [],
        idempotencyKey: key,
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof PermanentEmailError) {
        await deps.store.markRejected(record.id, { error: message, attempts });
        log.warn("email.rejected", { emailId: record.id, key, kind: params.kind, attempts, err: error });
        return { status: "rejected", emailId: record.id };
      }
      await deps.store.markFailed(record.id, { error: message, attempts });
      log.error("email.failed", { emailId: record.id, key, attempts, err: error });
      throw error;
    }

    await deps.store.markSent(record.id, { provider: deps.transport.name, messageId, attempts });
    log.info("email.sent", { emailId: record.id, key, kind: params.kind, provider: deps.transport.name });
    return { status: "sent", emailId: record.id, messageId };
  }

  return { send };
}

export type Gateway = ReturnType<typeof createGateway>;
