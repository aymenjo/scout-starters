import { createHash, randomUUID } from "node:crypto";
import { signCalPayload } from "@/lib/cal/signature";
import { calFixtures, loadCalFixture, type FormFixture } from "../../test/fixtures/cal";
import { APP_URL, requireEnv } from "./stack";

/** Webhooks Cal.com signés, construits à partir des fixtures enregistrées. */

export type CalFixture = keyof typeof calFixtures;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

interface Envelope {
  triggerEvent: string;
  createdAt?: string;
  payload: Record<string, unknown> & {
    responses?: Record<string, { value?: unknown }>;
    attendees?: Array<{ email?: string }>;
  };
}

export interface BookOptions {
  fixture: CalFixture;
  /** Email du prospect ; par défaut, une adresse neuve propre au test. */
  email?: string;
  /** Début du créneau, compté depuis maintenant (défaut : 2 jours). */
  startIn?: number;
  /** Remplace le besoin (et donc le marqueur lu par l'analyseur simulé). */
  need?: string;
  /** Remplace d'autres réponses, par slug (null : sans réponse). */
  responses?: Record<string, string | null>;
  /** Durée du créneau (défaut : celle de la fixture). */
  durationMs?: number;
  /** Décalage de la réservation `rescheduleOf`. */
  rescheduleOf?: string;
  /** Avec rescheduleOf : décalage confirmé d'office (BOOKING_RESCHEDULED, ACCEPTED). */
  autoConfirmed?: boolean;
}

export interface Sent {
  uid: string;
  email: string;
  startAt: Date;
  body: string;
  status: number;
  json: Record<string, unknown>;
}

/** Adresse neuve : un prospect par test, pour que les parcours ne se croisent pas. */
export function newEmail(tag: string): string {
  return `e2e-${tag.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test`;
}

export function buildBooking(options: BookOptions): { body: string; uid: string; email: string; startAt: Date } {
  const json = loadCalFixture(options.fixture) as unknown as Envelope;
  const payload = json.payload;
  const uid = `e2e-${randomUUID()}`;
  const email = options.email ?? newEmail(options.fixture);

  const duration = options.durationMs ?? Date.parse(String(payload.endTime)) - Date.parse(String(payload.startTime));
  const startAt = new Date(Date.now() + (options.startIn ?? 2 * DAY));
  startAt.setUTCMilliseconds(0);

  payload.uid = uid;
  payload.iCalUID = `${uid}@Cal.com`;
  payload.startTime = startAt.toISOString();
  payload.endTime = new Date(startAt.getTime() + duration).toISOString();
  json.createdAt = new Date().toISOString();
  if (payload.responses?.email) payload.responses.email.value = email;
  if (payload.attendees?.[0]) payload.attendees[0].email = email;
  if (options.need !== undefined && payload.responses?.besoin) payload.responses.besoin.value = options.need;
  for (const [slug, value] of Object.entries(options.responses ?? {})) {
    if (payload.responses) payload.responses[slug] = { ...payload.responses[slug], value };
  }

  if (options.rescheduleOf) {
    payload.rescheduleUid = options.rescheduleOf;
    json.triggerEvent = options.autoConfirmed ? "BOOKING_RESCHEDULED" : "BOOKING_REQUESTED";
    payload.status = options.autoConfirmed ? "ACCEPTED" : "PENDING";
  }

  return { body: JSON.stringify(json), uid, email, startAt };
}

/** Envoie un corps au webhook Cal.com, signé avec CAL_WEBHOOK_SECRET (ou un faux secret). */
export async function postCal(
  body: string,
  options: { badSignature?: boolean } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const secret = requireEnv("CAL_WEBHOOK_SECRET");
  const response = await fetch(`${APP_URL}/api/webhooks/cal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-cal-signature-256": signCalPayload(body, options.badSignature ? `${secret}-faux` : secret),
    },
    body,
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

/** Une réservation Cal.com (BOOKING_REQUESTED, ou un décalage). */
export async function book(options: BookOptions): Promise<Sent> {
  const built = buildBooking(options);
  const response = await postCal(built.body);
  return { ...built, ...response };
}

/** Annulation par le prospect (BOOKING_CANCELLED). */
export async function cancel(uid: string, email: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const json = loadCalFixture("cancelled") as unknown as Envelope;
  json.payload.uid = uid;
  json.payload.iCalUID = `${uid}@Cal.com`;
  json.createdAt = new Date().toISOString();
  if (json.payload.responses?.email) json.payload.responses.email.value = email;
  if (json.payload.attendees?.[0]) json.payload.attendees[0].email = email;
  return postCal(JSON.stringify(json));
}

export interface FormSent {
  email: string;
  body: string;
  /** Clé de dédoublonnage attendue (empreinte du corps). */
  externalId: string;
  status: number;
  json: Record<string, unknown>;
}

/** Soumission du formulaire de routage (FORM_SUBMITTED), avec une adresse et une date neuves. */
export function buildForm(fixture: FormFixture, options: { email?: string } = {}): { body: string; email: string; externalId: string } {
  const json = loadCalFixture(fixture) as unknown as Envelope;
  const email = options.email ?? newEmail(fixture);
  json.createdAt = new Date().toISOString();
  const responses = json.payload.responses as Record<string, { value?: unknown; response?: unknown }>;
  responses.email = { value: email, response: email };
  json.payload.email = email;
  const body = JSON.stringify(json);
  return { body, email, externalId: `FORM_SUBMITTED:sha256-${createHash("sha256").update(body).digest("hex")}` };
}

export async function submitForm(fixture: FormFixture, options: { email?: string } = {}): Promise<FormSent> {
  const built = buildForm(fixture, options);
  return { ...built, ...(await postCal(built.body)) };
}

