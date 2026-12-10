import { MAILPIT_URL } from "./stack";
import { waitFor } from "./wait";

/** Boîte de réception Mailpit (SMTP local de Supabase), API v1. */

export interface MailSummary {
  ID: string;
  Subject: string;
  To: Array<{ Address: string }>;
  Created: string;
}

export interface Mail {
  ID: string;
  Subject: string;
  Text: string;
  HTML: string;
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${MAILPIT_URL}/api/v1/${path}`);
  if (!response.ok) throw new Error(`Mailpit ${path} : ${response.status}`);
  return (await response.json()) as T;
}

/** Messages reçus par une adresse, du plus ancien au plus récent. */
export async function inbox(address: string): Promise<MailSummary[]> {
  const result = await get<{ messages: MailSummary[] }>(
    `search?query=${encodeURIComponent(`to:"${address}"`)}&limit=50`,
  );
  return result.messages.reverse();
}

export function read(id: string): Promise<Mail> {
  return get<Mail>(`message/${id}`);
}

export function headers(id: string): Promise<Record<string, string[]>> {
  return get<Record<string, string[]>>(`message/${id}/headers`);
}

/** Liens du corps HTML d'un message. */
export function links(mail: Mail): string[] {
  return [...mail.HTML.matchAll(/href="([^"]+)"/g)].map((match) => match[1]!.replaceAll("&amp;", "&"));
}

/** Attend le n-ième message reçu par une adresse (n à partir de 1). */
export async function nthMail(address: string, n: number, timeoutMs?: number): Promise<Mail> {
  const summary = await waitFor(`${n} email(s) reçu(s) par ${address}`, async () => (await inbox(address))[n - 1], timeoutMs);
  return read(summary.ID);
}

/**
 * Lien « ne plus être contacté » d'un message, après vérification qu'il est
 * à la fois dans le corps et dans l'en-tête List-Unsubscribe (avec
 * List-Unsubscribe-Post pour le bouton natif).
 */
export async function unsubscribeLink(mail: Mail): Promise<string> {
  const bodyLink = links(mail).find((href) => href.includes("/api/desinscription?t="));
  if (!bodyLink) throw new Error(`Pas de lien de désinscription dans « ${mail.Subject} »`);
  const mailHeaders = await headers(mail.ID);
  const listUnsubscribe = mailHeaders["List-Unsubscribe"]?.[0] ?? "";
  if (!listUnsubscribe.includes(`<${bodyLink}>`)) {
    throw new Error(`List-Unsubscribe (${listUnsubscribe}) ne reprend pas le lien du corps (${bodyLink})`);
  }
  if (mailHeaders["List-Unsubscribe-Post"]?.[0] !== "List-Unsubscribe=One-Click") {
    throw new Error(`List-Unsubscribe-Post absent de « ${mail.Subject} »`);
  }
  return bodyLink;
}

/** Message retrouvé par son Message-ID (emails au consultant : tous à la même adresse). */
export async function mailByMessageId(messageId: string): Promise<Mail> {
  const id = messageId.replace(/^<|>$/g, "");
  const summary = await waitFor(`message ${id} dans Mailpit`, async () => {
    const result = await get<{ messages: MailSummary[] }>(`search?query=${encodeURIComponent(`message-id:"${id}"`)}`);
    return result.messages[0];
  });
  return read(summary.ID);
}

