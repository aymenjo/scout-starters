import { Resend } from "resend";
import type { EmailTransport, OutgoingEmail } from "./types";

type ResendClient = Pick<Resend, "emails">;

/**
 * Transport de prod. Le SDK renvoie `{ error }` au lieu de lever : on lève
 * nous-mêmes pour que l'étape Inngest réessaie. La clé d'idempotence est
 * transmise à Resend (en-tête Idempotency-Key) : un nouvel essai identique
 * dans les 24 h ne produit pas de second envoi.
 */
export function createResendTransport(apiKey: string, client: ResendClient = new Resend(apiKey)): EmailTransport {
  return {
    name: "resend",
    async send(email: OutgoingEmail) {
      const { data, error } = await client.emails.send(
        {
          from: email.from,
          to: [email.to],
          replyTo: email.replyTo,
          subject: email.subject,
          html: email.html,
          text: email.text,
          headers: email.headers,
          attachments: email.attachments.map((attachment) => ({
            filename: attachment.filename,
            content: Buffer.from(attachment.content, "utf8"),
            contentType: attachment.contentType,
          })),
        },
        { idempotencyKey: email.idempotencyKey },
      );
      if (error) {
        throw new Error(`Resend a refusé l'envoi : ${error.name} : ${error.message}`);
      }
      return { messageId: data?.id ?? null };
    },
  };
}
