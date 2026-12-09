import { Resend, type ErrorResponse } from "resend";
import { PermanentEmailError, type EmailTransport, type OutgoingEmail } from "./types";

type ResendClient = Pick<Resend, "emails">;

/** Clé absente, invalide ou restreinte : à corriger dans Vercel, puis à réessayer. */
const AUTH_ERRORS = new Set<ErrorResponse["name"]>(["missing_api_key", "invalid_api_key", "restricted_api_key"]);

/**
 * Rejet définitif : `validation_error` (dont l'expéditeur de test vers une
 * autre adresse que celle du compte, en 403) ou 422. Les erreurs
 * d'authentification, 429 et 5xx restent réessayables.
 */
export function isPermanentResendError(error: Pick<ErrorResponse, "name" | "statusCode">): boolean {
  if (AUTH_ERRORS.has(error.name)) return false;
  return error.name === "validation_error" || error.statusCode === 422;
}

/**
 * Transport de prod. Le SDK renvoie `{ error }` au lieu de lever : on lève
 * nous-mêmes pour que l'étape Inngest réessaie, sauf rejet définitif
 * (`PermanentEmailError`). La clé d'idempotence est transmise à Resend
 * (en-tête Idempotency-Key) : un nouvel essai identique dans les 24 h ne
 * produit pas de second envoi.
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
        const message = `Resend a refusé l'envoi : ${error.name} (${error.statusCode ?? "?"}) : ${error.message}`;
        throw isPermanentResendError(error) ? new PermanentEmailError(message) : new Error(message);
      }
      return { messageId: data?.id ?? null };
    },
  };
}
