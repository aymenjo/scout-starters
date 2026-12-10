import type { EmailAttachment } from "@/lib/email/types";

export interface OutgoingEmail {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  attachments: EmailAttachment[];
  idempotencyKey: string;
}

export interface EmailTransport {
  readonly name: "resend" | "smtp";
  /**
   * Lève une exception en cas d'échec, pour que l'étape Inngest réessaie ;
   * `PermanentEmailError` quand un nouvel essai ne changerait rien.
   */
  send(email: OutgoingEmail): Promise<{ messageId: string | null }>;
}

/**
 * Rejet définitif du fournisseur : un nouvel essai donnerait le même refus
 * (ex. expéditeur de test Resend vers une adresse autre que celle du compte).
 * La passerelle enregistre l'email `rejected` et le parcours continue.
 */
export class PermanentEmailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentEmailError";
  }
}
