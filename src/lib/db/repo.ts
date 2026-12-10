import type { PostgrestError } from "@supabase/supabase-js";
import type { IngestInput } from "@/lib/cal/payload";
import type { Decision } from "@/lib/domain/decision";
import type {
  AlternativeKind,
  Answers,
  BookingStatus,
  DecisionAuthor,
  EmailRefusalReason,
  InquiryStatus,
  ReasonCode,
  WebhookStatus,
} from "@/lib/domain/types";
import type { EmailRecord, EmailStore, Recipient } from "@/lib/email/gateway";
import { getDb, type Db } from "./client";
import type { Json } from "./database.types";

/** Accès à la base. Toutes les fonctions lèvent en cas d'erreur Supabase. */

export class DbError extends Error {
  constructor(
    context: string,
    readonly cause: PostgrestError,
  ) {
    super(`${context} : ${cause.message} (${cause.code})`);
    this.name = "DbError";
  }
}

const UNIQUE_VIOLATION = "23505";

function fail(context: string, error: PostgrestError): never {
  throw new DbError(context, error);
}

const toDate = (value: string | null): Date | null => (value ? new Date(value) : null);

// ---------------------------------------------------------------------------
// Passerelle d'envoi
// ---------------------------------------------------------------------------

const EMAIL_COLUMNS = "id, kind, prospect_id, status, refusal_reason, attempts, created_at";

type EmailRow = {
  id: string;
  kind: EmailRecord["kind"];
  prospect_id: string;
  status: EmailRecord["status"];
  refusal_reason: EmailRefusalReason | null;
  attempts: number;
  created_at: string;
};

function toEmailRecord(row: EmailRow): EmailRecord {
  return {
    id: row.id,
    kind: row.kind,
    prospectId: row.prospect_id,
    status: row.status,
    refusalReason: row.refusal_reason,
    attempts: row.attempts,
    createdAt: new Date(row.created_at),
  };
}

export function createEmailStore(db: Db = getDb()): EmailStore {
  return {
    async insertPending(input) {
      const { data, error } = await db
        .from("outbound_emails")
        .insert({
          kind: input.kind,
          idempotency_key: input.idempotencyKey,
          prospect_id: input.prospectId,
          inquiry_id: input.inquiryId,
          status: "pending",
        })
        .select(EMAIL_COLUMNS)
        .single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return null;
        fail("outbound_emails.insert", error);
      }
      return toEmailRecord(data);
    },

    async findByKey(idempotencyKey) {
      const { data, error } = await db
        .from("outbound_emails")
        .select(EMAIL_COLUMNS)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (error) fail("outbound_emails.findByKey", error);
      return data ? toEmailRecord(data) : null;
    },

    async getRecipient(prospectId, inquiryId): Promise<Recipient> {
      const [prospect, inquiry] = await Promise.all([
        db.from("prospects").select("email, name, unsubscribed_at").eq("id", prospectId).single(),
        db.from("inquiries").select("prospect_id, consent_at").eq("id", inquiryId).single(),
      ]);
      if (prospect.error) fail("prospects.get", prospect.error);
      if (inquiry.error) fail("inquiries.get", inquiry.error);
      if (inquiry.data.prospect_id !== prospectId) {
        throw new Error(`La demande ${inquiryId} n'appartient pas au prospect ${prospectId}`);
      }
      return {
        email: prospect.data.email,
        name: prospect.data.name,
        unsubscribedAt: toDate(prospect.data.unsubscribed_at),
        consentAt: toDate(inquiry.data.consent_at),
      };
    },

    async markRefused(id, reason) {
      const { error } = await db
        .from("outbound_emails")
        .update({ status: "refused", refusal_reason: reason })
        .eq("id", id);
      if (error) fail("outbound_emails.markRefused", error);
    },

    async markSent(id, info) {
      const { error } = await db
        .from("outbound_emails")
        .update({
          status: "sent",
          provider: info.provider,
          provider_message_id: info.messageId,
          attempts: info.attempts,
          error: null,
          sent_at: new Date().toISOString(),
        })
        .eq("id", id);
      if (error) fail("outbound_emails.markSent", error);
    },

    async markFailed(id, info) {
      const { error } = await db
        .from("outbound_emails")
        .update({ status: "failed", error: info.error.slice(0, 2000), attempts: info.attempts })
        .eq("id", id);
      if (error) fail("outbound_emails.markFailed", error);
    },
  };
}

// ---------------------------------------------------------------------------
// Désinscription
// ---------------------------------------------------------------------------

/** Pose unsubscribed_at si elle est encore nulle. */
export async function unsubscribeProspect(
  prospectId: string,
  db: Db = getDb(),
): Promise<"unsubscribed" | "already_unsubscribed" | "not_found"> {
  const { data, error } = await db
    .from("prospects")
    .update({ unsubscribed_at: new Date().toISOString() })
    .eq("id", prospectId)
    .is("unsubscribed_at", null)
    .select("id");
  if (error) fail("prospects.unsubscribe", error);
  if (data.length > 0) return "unsubscribed";

  const existing = await db.from("prospects").select("id").eq("id", prospectId).maybeSingle();
  if (existing.error) fail("prospects.get", existing.error);
  return existing.data ? "already_unsubscribed" : "not_found";
}

// ---------------------------------------------------------------------------
// webhook_events
// ---------------------------------------------------------------------------

export interface WebhookEventRef {
  id: string;
  status: WebhookStatus;
}

/** Enregistre un webhook avant tout traitement ; null si la clé externe existe déjà. */
export async function insertWebhookEvent(
  input: {
    externalId: string;
    triggerEvent: string;
    rawBody: string;
    payload: Json | null;
    headers: Record<string, string>;
    status: WebhookStatus;
  },
  db: Db = getDb(),
): Promise<WebhookEventRef | null> {
  const { data, error } = await db
    .from("webhook_events")
    .insert({
      source: "cal",
      external_id: input.externalId,
      trigger_event: input.triggerEvent,
      raw_body: input.rawBody,
      payload: input.payload,
      headers: input.headers,
      status: input.status,
      processed_at: input.status === "ignored" ? new Date().toISOString() : null,
    })
    .select("id, status")
    .single();
  if (error) {
    if (error.code === UNIQUE_VIOLATION) return null;
    fail("webhook_events.insert", error);
  }
  return data;
}

export async function findWebhookEvent(externalId: string, db: Db = getDb()): Promise<WebhookEventRef | null> {
  const { data, error } = await db
    .from("webhook_events")
    .select("id, status")
    .eq("source", "cal")
    .eq("external_id", externalId)
    .maybeSingle();
  if (error) fail("webhook_events.find", error);
  return data;
}

export async function getWebhookEvent(
  id: string,
  db: Db = getDb(),
): Promise<{ id: string; status: WebhookStatus; payload: Json | null; receivedAt: string }> {
  const { data, error } = await db
    .from("webhook_events")
    .select("id, status, payload, received_at")
    .eq("id", id)
    .single();
  if (error) fail("webhook_events.get", error);
  return { id: data.id, status: data.status, payload: data.payload, receivedAt: data.received_at };
}

export async function markWebhookEvent(
  id: string,
  patch: { status: WebhookStatus; error?: string | null; processed?: boolean },
  db: Db = getDb(),
): Promise<void> {
  const { error } = await db
    .from("webhook_events")
    .update({
      status: patch.status,
      ...(patch.error !== undefined ? { error: patch.error?.slice(0, 2000) ?? null } : {}),
      ...(patch.processed ? { processed_at: new Date().toISOString() } : {}),
    })
    .eq("id", id);
  if (error) fail("webhook_events.mark", error);
}

// ---------------------------------------------------------------------------
// Demandes et réservations
// ---------------------------------------------------------------------------

export interface IngestResult {
  prospectId: string;
  inquiryId: string;
  bookingId: string;
  inquiryStatus: InquiryStatus;
  created: boolean;
}

/** Ingestion atomique et idempotente (fonction SQL ingest_booking_request). */
export async function ingestBookingRequest(input: IngestInput, db: Db = getDb()): Promise<IngestResult> {
  const { data, error } = await db.rpc("ingest_booking_request", { p_input: input as unknown as Json });
  if (error) fail("ingest_booking_request", error);
  const row = data[0];
  if (!row) throw new Error("ingest_booking_request : aucune ligne renvoyée");
  return {
    prospectId: row.prospect_id,
    inquiryId: row.inquiry_id,
    bookingId: row.booking_id,
    inquiryStatus: row.inquiry_status,
    created: row.created,
  };
}

/** État d'une demande et de sa réservation, tel que le lit le tri. Dates en ISO 8601. */
export interface TriageState {
  inquiry: {
    id: string;
    prospectId: string;
    status: InquiryStatus;
    decidedBy: DecisionAuthor | null;
    reasonCode: ReasonCode | null;
    reason: string | null;
    summary: string | null;
    alternative: AlternativeKind | null;
    answers: Answers;
    verdictSentAt: string | null;
  };
  prospect: { company: string | null; role: string | null; website: string | null };
  booking: {
    id: string;
    calUid: string;
    icalUid: string | null;
    startAt: string;
    endAt: string;
    status: BookingStatus;
    meetingUrl: string | null;
  };
}

export async function getTriageState(inquiryId: string, bookingId: string, db: Db = getDb()): Promise<TriageState> {
  const [inquiry, booking] = await Promise.all([
    db
      .from("inquiries")
      .select(
        "id, prospect_id, status, decided_by, reason_code, reason, summary, alternative, answers, verdict_sent_at, prospects (company, role, website)",
      )
      .eq("id", inquiryId)
      .single(),
    db
      .from("bookings")
      .select("id, inquiry_id, cal_uid, ical_uid, start_at, end_at, status, meeting_url")
      .eq("id", bookingId)
      .single(),
  ]);
  if (inquiry.error) fail("inquiries.get", inquiry.error);
  if (booking.error) fail("bookings.get", booking.error);
  if (booking.data.inquiry_id !== inquiryId) {
    throw new Error(`La réservation ${bookingId} n'appartient pas à la demande ${inquiryId}`);
  }
  const i = inquiry.data;
  const b = booking.data;
  return {
    inquiry: {
      id: i.id,
      prospectId: i.prospect_id,
      status: i.status,
      decidedBy: i.decided_by,
      reasonCode: i.reason_code,
      reason: i.reason,
      summary: i.summary,
      alternative: i.alternative,
      answers: i.answers as unknown as Answers,
      verdictSentAt: i.verdict_sent_at,
    },
    prospect: {
      company: i.prospects?.company ?? null,
      role: i.prospects?.role ?? null,
      website: i.prospects?.website ?? null,
    },
    booking: {
      id: b.id,
      calUid: b.cal_uid,
      icalUid: b.ical_uid,
      startAt: b.start_at,
      endAt: b.end_at,
      status: b.status,
      meetingUrl: b.meeting_url,
    },
  };
}

/**
 * Enregistre la décision si la demande est encore en attente. Renvoie false
 * si une décision existait déjà (elle n'est jamais écrasée).
 */
export async function recordDecision(
  inquiryId: string,
  decision: Decision,
  analysis: Json,
  db: Db = getDb(),
): Promise<boolean> {
  const { data, error } = await db
    .from("inquiries")
    .update({
      status: decision.status,
      decided_by: decision.decidedBy,
      reason_code: decision.reasonCode,
      reason: decision.reason,
      summary: decision.summary,
      alternative: decision.alternative,
      analysis,
      decided_at: new Date().toISOString(),
    })
    .eq("id", inquiryId)
    .eq("status", "pending")
    .select("id");
  if (error) fail("inquiries.recordDecision", error);
  return data.length > 0;
}

export async function markBookingStatus(
  bookingId: string,
  status: BookingStatus,
  extra: { meetingUrl?: string | null } = {},
  db: Db = getDb(),
): Promise<void> {
  const { error } = await db
    .from("bookings")
    .update({ status, ...(extra.meetingUrl ? { meeting_url: extra.meetingUrl } : {}) })
    .eq("id", bookingId);
  if (error) fail("bookings.markStatus", error);
}

/** Pose verdict_sent_at si elle est encore nulle. */
export async function markVerdictSent(inquiryId: string, db: Db = getDb()): Promise<void> {
  const { error } = await db
    .from("inquiries")
    .update({ verdict_sent_at: new Date().toISOString() })
    .eq("id", inquiryId)
    .is("verdict_sent_at", null);
  if (error) fail("inquiries.markVerdictSent", error);
}
