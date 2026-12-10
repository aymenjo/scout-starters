import { createHash } from "node:crypto";
import { z } from "zod";
import { answerLabels, bookingFields, CONSENT_VALUES, type AnswerKey } from "@/config/booking-fields";
import type { Answers, InquirySource } from "@/lib/domain/types";

/**
 * Payloads des webhooks Cal.com (version 2021-10-20) :
 * `{ triggerEvent, createdAt, payload: { … } }`. Seuls les champs utiles à
 * Scout sont validés ; le reste est conservé tel quel dans webhook_events.
 */

/** Déclencheurs que Scout enregistre. Les autres (PING…) sont acquittés sans trace. */
export const KNOWN_TRIGGERS = [
  "BOOKING_REQUESTED",
  "BOOKING_CANCELLED",
  "BOOKING_RESCHEDULED",
  "FORM_SUBMITTED",
] as const;
export type KnownTrigger = (typeof KNOWN_TRIGGERS)[number];

const EnvelopeSchema = z.object({
  triggerEvent: z.string().min(1),
  createdAt: z.string().optional(),
  payload: z.unknown(),
});

export type CalEnvelope = z.infer<typeof EnvelopeSchema>;

export function parseEnvelope(json: unknown): CalEnvelope | null {
  const result = EnvelopeSchema.safeParse(json);
  return result.success ? result.data : null;
}

export function isKnownTrigger(trigger: string): trigger is KnownTrigger {
  return (KNOWN_TRIGGERS as readonly string[]).includes(trigger);
}

/** Références d'une réservation, lues sans valider tout le payload. */
export function bookingRef(payload: unknown): { uid: string | null; eventTypeId: string | null } {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const uid = typeof record.uid === "string" && record.uid.trim() ? record.uid.trim() : null;
  const raw = record.eventTypeId;
  const eventTypeId = typeof raw === "number" || (typeof raw === "string" && raw.trim()) ? String(raw).trim() : null;
  return { uid, eventTypeId };
}

/**
 * Clé de dédoublonnage d'un webhook : `<TRIGGER>:<uid>`. Sans uid
 * (FORM_SUBMITTED) : l'identifiant de la réponse s'il est transmis, sinon
 * l'empreinte du corps brut.
 */
export function webhookExternalId(trigger: string, payload: unknown, rawBody: string): string {
  const { uid } = bookingRef(payload);
  if (uid) return `${trigger}:${uid}`;
  const responseId = formResponseId(payload);
  if (responseId) return `${trigger}:response-${responseId}`;
  return `${trigger}:sha256-${createHash("sha256").update(rawBody).digest("hex")}`;
}

/** Identifiant de la réponse d'un formulaire de routage, si Cal.com le transmet. */
function formResponseId(payload: unknown): string | null {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const raw = record.responseId;
  return typeof raw === "number" || (typeof raw === "string" && raw.trim()) ? String(raw).trim() : null;
}

// ---------------------------------------------------------------------------
// BOOKING_REQUESTED et BOOKING_RESCHEDULED
// ---------------------------------------------------------------------------

const isoDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)), "date invalide");

const BookingPayloadSchema = z.object({
  uid: z.string().trim().min(1),
  /** Décalage : uid de la réservation d'origine. */
  rescheduleUid: z.string().nullish(),
  fromReschedule: z.string().nullish(),
  status: z.string().nullish(),
  iCalUID: z.string().nullish(),
  eventTypeId: z.union([z.number(), z.string()]).nullish(),
  startTime: isoDate,
  endTime: isoDate,
  attendees: z
    .array(z.object({ email: z.string().nullish(), name: z.string().nullish() }).loose())
    .nullish(),
  responses: z.record(z.string(), z.object({ value: z.unknown().optional() }).loose()).nullish(),
  location: z.string().nullish(),
  metadata: z.object({ videoCallUrl: z.string().nullish() }).loose().nullish(),
  videoCallData: z.object({ url: z.string().nullish() }).loose().nullish(),
});

export interface BookingRequest {
  uid: string;
  /** Décalage : uid de la réservation d'origine ; sinon null. */
  rescheduleUid: string | null;
  /** Statut annoncé par Cal.com : en attente (à trier) ou déjà acceptée (décalage confirmé d'office). */
  status: "pending" | "accepted";
  icalUid: string | null;
  eventTypeId: string | null;
  /** ISO 8601 */
  startAt: string;
  /** ISO 8601 */
  endAt: string;
  email: string;
  name: string | null;
  company: string | null;
  website: string | null;
  role: string | null;
  answers: Answers;
  consent: boolean;
  meetingUrl: string | null;
  /** Date du webhook côté Cal.com (ISO 8601). */
  createdAt: string | null;
}

export class CalPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalPayloadError";
  }
}

/** Valeur d'une réponse Cal.com ramenée à du texte (null si vide). */
export function asText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const items = value.map(asText).filter((item): item is string => item !== null);
    return items.length ? items.join(", ") : null;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    // Champ « nom » scindé : { firstName, lastName }.
    if ("firstName" in record || "lastName" in record) {
      return asText([record.firstName, record.lastName].filter(Boolean).join(" "));
    }
    if ("value" in record) return asText(record.value);
  }
  return null;
}

function isHttpUrl(value: string | null | undefined): value is string {
  return !!value && /^https?:\/\//i.test(value.trim());
}

export function isConsent(value: unknown): boolean {
  if (value === true) return true;
  const text = asText(value);
  return text !== null && CONSENT_VALUES.includes(text.toLowerCase());
}

function parseBooking(json: unknown, trigger: "BOOKING_REQUESTED" | "BOOKING_RESCHEDULED"): BookingRequest {
  const envelope = parseEnvelope(json);
  if (!envelope) throw new CalPayloadError("payload Cal.com illisible");
  if (envelope.triggerEvent !== trigger) {
    throw new CalPayloadError(`déclencheur inattendu : ${envelope.triggerEvent}`);
  }
  const result = BookingPayloadSchema.safeParse(envelope.payload);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join(".") || "(racine)").join(", ");
    throw new CalPayloadError(`payload ${trigger} invalide : ${fields}`);
  }
  const booking = result.data;
  const responses = booking.responses ?? {};
  const attendee = booking.attendees?.[0];
  const field = (slug: string): string | null => asText(responses[slug]?.value);

  const email = field("email") ?? asText(attendee?.email);
  if (!email || !email.includes("@")) throw new CalPayloadError(`payload ${trigger} sans email`);

  if (Date.parse(booking.endTime) <= Date.parse(booking.startTime)) {
    throw new CalPayloadError(`payload ${trigger} : fin avant le début`);
  }

  const rescheduleUid = [booking.rescheduleUid, booking.fromReschedule]
    .map((value) => value?.trim())
    .find((value): value is string => !!value && value !== booking.uid) ?? null;
  if (trigger === "BOOKING_RESCHEDULED" && !rescheduleUid) {
    throw new CalPayloadError("payload BOOKING_RESCHEDULED sans réservation d'origine (rescheduleUid)");
  }
  // Un décalage confirmé d'office arrive en BOOKING_RESCHEDULED, accepté ;
  // une réservation à trier arrive en BOOKING_REQUESTED, en attente.
  const status = trigger === "BOOKING_RESCHEDULED" && booking.status?.toUpperCase() !== "PENDING" ? "accepted" : "pending";

  const answers = Object.fromEntries(
    (Object.keys(answerLabels) as AnswerKey[]).map((key) => [key, field(bookingFields[key])]),
  ) as Answers;

  const meetingUrl = [booking.metadata?.videoCallUrl, booking.videoCallData?.url, booking.location].find(isHttpUrl);

  return {
    uid: booking.uid,
    rescheduleUid,
    status,
    icalUid: booking.iCalUID?.trim() || null,
    eventTypeId: booking.eventTypeId === null || booking.eventTypeId === undefined ? null : String(booking.eventTypeId),
    startAt: new Date(booking.startTime).toISOString(),
    endAt: new Date(booking.endTime).toISOString(),
    email,
    name: field("name") ?? asText(attendee?.name),
    company: field(bookingFields.company),
    website: field(bookingFields.website),
    role: field(bookingFields.role),
    answers,
    consent: isConsent(responses[bookingFields.consent]?.value),
    meetingUrl: meetingUrl?.trim() ?? null,
    createdAt: envelope.createdAt && !Number.isNaN(Date.parse(envelope.createdAt)) ? envelope.createdAt : null,
  };
}

/** Valide un webhook BOOKING_REQUESTED (nouvelle réservation, ou décalage à confirmer) et en extrait la demande. */
export function parseBookingRequested(json: unknown): BookingRequest {
  return parseBooking(json, "BOOKING_REQUESTED");
}

/** Valide un webhook BOOKING_RESCHEDULED (décalage, en général confirmé d'office). */
export function parseBookingRescheduled(json: unknown): BookingRequest {
  return parseBooking(json, "BOOKING_RESCHEDULED");
}

// ---------------------------------------------------------------------------
// BOOKING_CANCELLED
// ---------------------------------------------------------------------------

const CancelledPayloadSchema = z.object({ uid: z.string().trim().min(1) }).loose();

export interface BookingCancellation {
  uid: string;
}

/** Valide un webhook BOOKING_CANCELLED. Le motif saisi par le prospect n'est pas conservé hors du payload brut. */
export function parseBookingCancelled(json: unknown): BookingCancellation {
  const envelope = parseEnvelope(json);
  if (!envelope) throw new CalPayloadError("payload Cal.com illisible");
  if (envelope.triggerEvent !== "BOOKING_CANCELLED") {
    throw new CalPayloadError(`déclencheur inattendu : ${envelope.triggerEvent}`);
  }
  const result = CancelledPayloadSchema.safeParse(envelope.payload);
  if (!result.success) throw new CalPayloadError("payload BOOKING_CANCELLED sans uid");
  return { uid: result.data.uid };
}

// ---------------------------------------------------------------------------
// Ingestion
// ---------------------------------------------------------------------------

/** Entrée de la fonction SQL ingest_booking_request. */
export interface IngestInput {
  email: string;
  name: string | null;
  company: string | null;
  website: string | null;
  role: string | null;
  source: Extract<InquirySource, "booking" | "direct_link">;
  answers: Answers;
  consent_at: string | null;
  received_at: string;
  cal_uid: string;
  ical_uid: string | null;
  start_at: string;
  end_at: string;
  meeting_url: string | null;
  reschedule_uid: string | null;
  status: "pending" | "accepted";
}

/**
 * Origine d'une réservation : l'event caché « Rendez-vous direct » (lien
 * « Repêcher »), confirmé sans analyse, ou l'event trié.
 */
export function sourceOf(request: Pick<BookingRequest, "eventTypeId">, directEventTypeId: string | null | undefined): IngestInput["source"] {
  return directEventTypeId && request.eventTypeId === directEventTypeId ? "direct_link" : "booking";
}

/**
 * Convertit la demande en entrée d'ingestion. Le consentement est daté de
 * la réservation (date du webhook Cal.com), à défaut de la réception.
 */
export function toIngestInput(
  request: BookingRequest,
  receivedAt: string,
  source: IngestInput["source"] = "booking",
): IngestInput {
  return {
    email: request.email,
    name: request.name,
    company: request.company,
    website: request.website,
    role: request.role,
    source,
    answers: request.answers,
    consent_at: request.consent ? (request.createdAt ?? receivedAt) : null,
    received_at: receivedAt,
    cal_uid: request.uid,
    ical_uid: request.icalUid,
    start_at: request.startAt,
    end_at: request.endAt,
    meeting_url: request.meetingUrl,
    reschedule_uid: request.rescheduleUid,
    status: request.status,
  };
}
