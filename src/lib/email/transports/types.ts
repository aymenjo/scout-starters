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
  /** Lève une exception en cas d'échec, pour que l'étape Inngest réessaie. */
  send(email: OutgoingEmail): Promise<{ messageId: string | null }>;
}
