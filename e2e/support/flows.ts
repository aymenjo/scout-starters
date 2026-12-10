import { bookingByUid, emailByKey, inquiry, promptsOf, type Booking, type Inquiry, type OutboundEmail, type Prompt } from "./db";
import { mailByMessageId, type Mail } from "./mailpit";
import { waitFor } from "./wait";

/** Étapes communes des parcours, observées dans la base. */

export async function booking(uid: string): Promise<Booking> {
  return waitFor(`réservation ${uid} enregistrée`, () => bookingByUid(uid));
}

/** Attend la décision du tri (la demande n'est plus « pending »). */
export async function triaged(uid: string): Promise<{ booking: Booking; inquiry: Inquiry }> {
  const row = await booking(uid);
  const decided = await waitFor(`demande de ${uid} triée`, async () => {
    const current = await inquiry(row.inquiry_id);
    return current.status !== "pending" ? current : null;
  });
  return { booking: row, inquiry: decided };
}

/** Attend que la réservation atteigne un état donné. */
export async function bookingWhere(
  uid: string,
  what: string,
  predicate: (row: Booking) => boolean,
  timeoutMs?: number,
): Promise<Booking> {
  return waitFor(`réservation ${uid} : ${what}`, async () => {
    const row = await bookingByUid(uid);
    return row && predicate(row) ? row : null;
  }, timeoutMs);
}

export function accepted(uid: string): Promise<Booking> {
  return bookingWhere(uid, "acceptée dans Cal.com", (row) => row.status === "accepted");
}

export function remindersStarted(uid: string): Promise<Booking> {
  return bookingWhere(uid, "rappels lancés", (row) => row.reminders_started_at !== null);
}

/** Attend l'avis du consultant, envoyé sur Telegram (message_id enregistré). */
export async function reviewPrompt(bookingId: string): Promise<Prompt> {
  return waitFor(`avis Telegram envoyé pour ${bookingId}`, async () => {
    const prompt = (await promptsOf(bookingId)).find((row) => row.kind === "review");
    return prompt?.message_id ? prompt : null;
  });
}

export async function promptWhere(
  bookingId: string,
  kind: Prompt["kind"],
  what: string,
  predicate: (row: Prompt) => boolean,
  timeoutMs?: number,
): Promise<Prompt> {
  return waitFor(`avis ${kind} de ${bookingId} : ${what}`, async () => {
    const prompt = (await promptsOf(bookingId)).find((row) => row.kind === kind);
    return prompt && predicate(prompt) ? prompt : null;
  }, timeoutMs);
}

/** Attend l'email envoyé au consultant sous une clé (fiche, récap), puis le lit dans Mailpit. */
export async function consultantMail(key: string, timeoutMs?: number): Promise<{ row: OutboundEmail; mail: Mail }> {
  const row = await waitFor(`email ${key} envoyé`, async () => {
    const email = await emailByKey(key);
    return email?.status === "sent" && email.provider_message_id ? email : null;
  }, timeoutMs);
  return { row, mail: await mailByMessageId(row.provider_message_id!) };
}

