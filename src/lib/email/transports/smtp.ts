import nodemailer from "nodemailer";
import type { EmailTransport, OutgoingEmail } from "./types";

/** Transport local : Mailpit de Supabase (127.0.0.1:54325), sans TLS ni authentification. */
export function createSmtpTransport(options: { host: string; port: number }): EmailTransport {
  const transporter = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: false,
    ignoreTLS: true,
  });
  return {
    name: "smtp",
    async send(email: OutgoingEmail) {
      const info = await transporter.sendMail({
        from: email.from,
        to: email.to,
        replyTo: email.replyTo,
        subject: email.subject,
        html: email.html,
        text: email.text,
        // La clé facilite les vérifications de bout en bout dans Mailpit.
        headers: { ...email.headers, "X-Scout-Idempotency-Key": email.idempotencyKey },
        attachments: email.attachments.map((attachment) => ({
          filename: attachment.filename,
          content: attachment.content,
          contentType: attachment.contentType,
        })),
      });
      return { messageId: info.messageId ?? null };
    },
  };
}
