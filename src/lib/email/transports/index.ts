import { getEnv } from "@/lib/env";
import { createResendTransport } from "./resend";
import { createSmtpTransport } from "./smtp";
import type { EmailTransport } from "./types";

export type { EmailTransport, OutgoingEmail } from "./types";

let transport: EmailTransport | undefined;

/** Resend en prod, SMTP (Mailpit) en local, selon EMAIL_TRANSPORT. */
export function getTransport(): EmailTransport {
  if (!transport) {
    const env = getEnv();
    transport =
      env.EMAIL_TRANSPORT === "resend"
        ? createResendTransport(env.RESEND_API_KEY as string)
        : createSmtpTransport({ host: env.SMTP_HOST, port: env.SMTP_PORT });
  }
  return transport;
}
