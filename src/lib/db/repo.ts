import type { PostgrestError } from "@supabase/supabase-js";
import type { IngestInput } from "@/lib/cal/payload";
import type { Decision } from "@/lib/domain/decision";
import type {
  AlternativeKind,
  Answers,
  Attendance,
  BookingClosedReason,
  BookingStatus,
  DecisionAuthor,
  EmailRecipient,
  EmailRefusalReason,
  EmailStatus,
  InquirySource,
  InquiryStatus,
  PromptResolution,
  ReasonCode,
  WebhookSource,
  WebhookStatus,
} from "@/lib/domain/types";
import type { EmailRecord, EmailStore, Recipient } from "@/lib/email/gateway";
import { noShowKey, verdictKey } from "@/lib/email/keys";
import type { ReviewView } from "@/lib/telegram/messages";
import { getDb, type Db } from "./client";
import type { Json } from "./database.types";
import type { RecapData } from "@/lib/recap/stats";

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

const EMAIL_COLUMNS = "id, kind, recipient, prospect_id, status, refusal_reason, attempts, created_at";

type EmailRow = {
  id: string;
  kind: EmailRecord["kind"];
  recipient: EmailRecipient;
  prospect_id: string | null;
  status: EmailRecord["status"];
  refusal_reason: EmailRefusalReason | null;
  attempts: number;
  created_at: string;
};

function toEmailRecord(row: EmailRow): EmailRecord {
  return {
    id: row.id,
    kind: row.kind,
    recipient: row.recipient,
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
          recipient: input.recipient,
          prospect_id: input.prospectId,
          inquiry_id: input.inquiryId,
          booking_id: input.bookingId,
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

    async markRejected(id, info) {
      const { error } = await db
        .from("outbound_emails")
        .update({ status: "rejected", error: info.error.slice(0, 2000), attempts: info.attempts })
        .eq("id", id);
      if (error) fail("outbound_emails.markRejected", error);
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
    source?: WebhookSource;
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
      source: input.source ?? "cal",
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

export async function findWebhookEvent(
  externalId: string,
  source: WebhookSource = "cal",
  db: Db = getDb(),
): Promise<WebhookEventRef | null> {
  const { data, error } = await db
    .from("webhook_events")
    .select("id, status")
    .eq("source", source)
    .eq("external_id", externalId)
    .maybeSingle();
  if (error) fail("webhook_events.find", error);
  return data;
}

export async function getWebhookEvent(
  id: string,
  db: Db = getDb(),
): Promise<{ id: string; status: WebhookStatus; triggerEvent: string | null; payload: Json | null; receivedAt: string }> {
  const { data, error } = await db
    .from("webhook_events")
    .select("id, status, trigger_event, payload, received_at")
    .eq("id", id)
    .single();
  if (error) fail("webhook_events.get", error);
  return {
    id: data.id,
    status: data.status,
    triggerEvent: data.trigger_event,
    payload: data.payload,
    receivedAt: data.received_at,
  };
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

export type IngestMode = "created" | "rescheduled" | "existing";

export interface IngestResult {
  prospectId: string;
  inquiryId: string;
  bookingId: string;
  inquiryStatus: InquiryStatus;
  created: boolean;
  /** created : nouvelle demande ; rescheduled : décalage sur la même demande ; existing : déjà ingérée. */
  mode: IngestMode;
  /** Demande active précédente du prospect, remplacée par celle-ci. */
  replacedInquiryId: string | null;
  /** Réservation dont celle-ci est le décalage. */
  rescheduledFromId: string | null;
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
    mode: row.mode as IngestMode,
    replacedInquiryId: row.replaced_inquiry_id,
    rescheduledFromId: row.rescheduled_from_id,
  };
}

/** Entrée de la fonction SQL record_screening (écarté du formulaire de routage). */
export interface ScreeningInput {
  webhook_event_id: string;
  email: string;
  name: string | null;
  company: string | null;
  website: string | null;
  role: string | null;
  answers: Answers;
  consent_at: string | null;
  received_at: string;
  reason_code: ReasonCode;
  reason: string;
  alternative: AlternativeKind;
  analysis: Json;
}

/** created : nouvel écarté ; existing : soumission déjà enregistrée ; reused : écarté du même prospect dans les 24 h. */
export type ScreeningMode = "created" | "existing" | "reused";

export interface ScreeningResult {
  prospectId: string;
  inquiryId: string;
  mode: ScreeningMode;
}

/** Écarté du formulaire, atomique et idempotent (fonction SQL record_screening). */
export async function recordScreening(input: ScreeningInput, db: Db = getDb()): Promise<ScreeningResult> {
  const { data, error } = await db.rpc("record_screening", { p_input: input as unknown as Json });
  if (error) fail("record_screening", error);
  const row = data[0];
  if (!row) throw new Error("record_screening : aucune ligne renvoyée");
  return { prospectId: row.prospect_id, inquiryId: row.inquiry_id, mode: row.mode as ScreeningMode };
}

/** Ce que lit le tri d'une demande, avec son statut (seule une demande en attente est triée). */
export interface InquiryForAnalysis {
  status: InquiryStatus;
  source: InquirySource;
  answers: Answers;
  company: string | null;
  role: string | null;
  website: string | null;
  /** Dernière présence renseignée du prospect (rendez-vous le plus récent), pour la règle d'absence. */
  lastAttendance: { attendance: Attendance; startAt: string } | null;
}

export async function getInquiryForAnalysis(inquiryId: string, db: Db = getDb()): Promise<InquiryForAnalysis> {
  const { data, error } = await db
    .from("inquiries")
    .select("status, source, prospect_id, answers, prospects (company, role, website)")
    .eq("id", inquiryId)
    .single();
  if (error) fail("inquiries.getForAnalysis", error);

  const last = await db
    .from("bookings")
    .select("attendance, start_at, inquiries!inner (prospect_id)")
    .eq("inquiries.prospect_id", data.prospect_id)
    .not("attendance", "is", null)
    .order("start_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last.error) fail("bookings.lastAttendance", last.error);

  return {
    status: data.status,
    source: data.source,
    answers: data.answers as unknown as Answers,
    company: data.prospects?.company ?? null,
    role: data.prospects?.role ?? null,
    website: data.prospects?.website ?? null,
    lastAttendance:
      last.data?.attendance ? { attendance: last.data.attendance, startAt: last.data.start_at } : null,
  };
}

/**
 * Enregistre la décision si la demande est encore en attente. Renvoie false
 * si une décision existait déjà ou si la demande a été remplacée entre-temps
 * (elle n'est jamais écrasée). Un doute n'est pas encore décidé : ni auteur
 * ni date.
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
      decided_at: decision.status === "in_review" ? null : new Date().toISOString(),
    })
    .eq("id", inquiryId)
    .eq("status", "pending")
    .select("id");
  if (error) fail("inquiries.recordDecision", error);
  return data.length > 0;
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

export interface BookingRef {
  id: string;
  inquiryId: string;
  status: BookingStatus;
  closedReason: BookingClosedReason | null;
}

export async function findBookingByCalUid(calUid: string, db: Db = getDb()): Promise<BookingRef | null> {
  const { data, error } = await db
    .from("bookings")
    .select("id, inquiry_id, status, closed_reason")
    .eq("cal_uid", calUid)
    .maybeSingle();
  if (error) fail("bookings.findByCalUid", error);
  return data ? { id: data.id, inquiryId: data.inquiry_id, status: data.status, closedReason: data.closed_reason } : null;
}

/** Cal.com a confirmé : statut aligné si la réservation était encore en attente, lien visio conservé. */
export async function markBookingAccepted(bookingId: string, meetingUrl: string | null, db: Db = getDb()): Promise<void> {
  const { error } = await db
    .from("bookings")
    .update({ status: "accepted", ...(meetingUrl ? { meeting_url: meetingUrl } : {}) })
    .eq("id", bookingId)
    .eq("status", "pending");
  if (error) fail("bookings.markAccepted", error);
}

/** Lien visio relu dans Cal.com (rappel du jour). */
export async function setMeetingUrl(bookingId: string, meetingUrl: string, db: Db = getDb()): Promise<void> {
  const { error } = await db.from("bookings").update({ meeting_url: meetingUrl }).eq("id", bookingId);
  if (error) fail("bookings.setMeetingUrl", error);
}

export interface CloseResult {
  bookingId: string;
  inquiryId: string;
  closedReason: BookingClosedReason;
  newlyClosed: boolean;
}

/**
 * Fermeture idempotente (fonction SQL close_booking) : l'intention déjà
 * posée est conservée, le statut Cal.com aligné. null si l'uid est inconnu.
 */
export async function closeBooking(
  calUid: string,
  reason: BookingClosedReason,
  status: BookingStatus,
  db: Db = getDb(),
): Promise<CloseResult | null> {
  const { data, error } = await db.rpc("close_booking", { p_cal_uid: calUid, p_reason: reason, p_status: status });
  if (error) fail("close_booking", error);
  const row = data[0];
  return row
    ? { bookingId: row.booking_id, inquiryId: row.inquiry_id, closedReason: row.closed_reason, newlyClosed: row.newly_closed }
    : null;
}

export async function markRemindersStarted(bookingId: string, db: Db = getDb()): Promise<void> {
  const { error } = await db
    .from("bookings")
    .update({ reminders_started_at: new Date().toISOString() })
    .eq("id", bookingId)
    .is("reminders_started_at", null);
  if (error) fail("bookings.markRemindersStarted", error);
}

/** Pose followup_started_at si elle est encore nulle (fiche et présence planifiées). */
export async function markFollowupStarted(bookingId: string, db: Db = getDb()): Promise<void> {
  const { error } = await db
    .from("bookings")
    .update({ followup_started_at: new Date().toISOString() })
    .eq("id", bookingId)
    .is("followup_started_at", null);
  if (error) fail("bookings.markFollowupStarted", error);
}

export async function markClosedSignaled(bookingId: string, db: Db = getDb()): Promise<void> {
  const { error } = await db
    .from("bookings")
    .update({ closed_signaled_at: new Date().toISOString() })
    .eq("id", bookingId)
    .is("closed_signaled_at", null);
  if (error) fail("bookings.markClosedSignaled", error);
}

// ---------------------------------------------------------------------------
// État relu par le réconciliateur
// ---------------------------------------------------------------------------

/** Réservation telle que la lit le réconciliateur. Dates en ISO 8601. */
export interface ReconcileBooking {
  id: string;
  calUid: string;
  startAt: string;
  status: BookingStatus;
  closedReason: BookingClosedReason | null;
  closedSignaledAt: string | null;
  remindersStartedAt: string | null;
  followupStartedAt: string | null;
  attendance: Attendance | null;
  createdAt: string;
}

/** Avis tel que le lit le réconciliateur. */
export interface ReconcileReview {
  id: string;
  bookingId: string;
  messageId: number | null;
  resolution: PromptResolution | null;
  timerStartedAt: string | null;
  messageSyncedAt: string | null;
}

/** Question de présence telle que la lit le réconciliateur. */
export interface ReconcileAttendancePrompt {
  id: string;
  bookingId: string;
  messageId: number | null;
  messageSyncedAt: string | null;
}

/**
 * Tout ce dont `nextActions` a besoin pour décider, relu dans une seule
 * étape : la demande, ses réservations, ses avis, l'email de refus et, si
 * elle est remplacée, le début de la nouvelle réservation.
 */
export interface ReconcileState {
  /** Instant de la lecture (ISO 8601). */
  now: string;
  inquiry: {
    id: string;
    prospectId: string;
    status: InquiryStatus;
    alternative: AlternativeKind | null;
    receivedAt: string;
    verdictSentAt: string | null;
    consentAt: string | null;
  };
  prospect: { unsubscribedAt: string | null };
  bookings: ReconcileBooking[];
  reviews: ReconcileReview[];
  /** Questions de présence des réservations de la demande. */
  attendancePrompts: ReconcileAttendancePrompt[];
  /** Emails « Absent » tentés, par réservation. */
  noShowEmails: Array<{ bookingId: string; status: EmailStatus }>;
  /** Statut de l'email de refus (clé de verdict), null s'il n'a jamais été tenté. */
  refusalEmail: EmailStatus | null;
  /** Demande remplacée : début de la réservation ouverte de la remplaçante. */
  replacementStartAt: string | null;
}

export async function getReconcileState(inquiryId: string, db: Db = getDb()): Promise<ReconcileState> {
  const now = new Date().toISOString();
  const [inquiry, bookings, prompts, email, noShows] = await Promise.all([
    db
      .from("inquiries")
      .select("id, prospect_id, status, alternative, received_at, verdict_sent_at, consent_at, replaced_by_id, prospects (unsubscribed_at)")
      .eq("id", inquiryId)
      .single(),
    db
      .from("bookings")
      .select(
        "id, cal_uid, start_at, status, closed_reason, closed_signaled_at, reminders_started_at, followup_started_at, attendance, created_at",
      )
      .eq("inquiry_id", inquiryId)
      .order("created_at", { ascending: true }),
    db
      .from("consultant_prompts")
      .select("id, kind, booking_id, message_id, resolution, timer_started_at, message_synced_at")
      .eq("inquiry_id", inquiryId)
      .in("kind", ["review", "attendance"]),
    db.from("outbound_emails").select("status").eq("idempotency_key", verdictKey(inquiryId)).maybeSingle(),
    db.from("outbound_emails").select("booking_id, status").eq("inquiry_id", inquiryId).eq("kind", "no_show"),
  ]);
  if (inquiry.error) fail("inquiries.getReconcileState", inquiry.error);
  if (bookings.error) fail("bookings.getReconcileState", bookings.error);
  if (prompts.error) fail("consultant_prompts.getReconcileState", prompts.error);
  if (email.error) fail("outbound_emails.getReconcileState", email.error);
  if (noShows.error) fail("outbound_emails.getNoShows", noShows.error);
  const withBooking = prompts.data.filter((r): r is typeof r & { booking_id: string } => r.booking_id !== null);

  let replacementStartAt: string | null = null;
  if (inquiry.data.replaced_by_id) {
    const replacement = await db
      .from("bookings")
      .select("start_at")
      .eq("inquiry_id", inquiry.data.replaced_by_id)
      .is("closed_reason", null)
      .maybeSingle();
    if (replacement.error) fail("bookings.getReplacement", replacement.error);
    replacementStartAt = replacement.data?.start_at ?? null;
  }

  const i = inquiry.data;
  return {
    now,
    inquiry: {
      id: i.id,
      prospectId: i.prospect_id,
      status: i.status,
      alternative: i.alternative,
      receivedAt: i.received_at,
      verdictSentAt: i.verdict_sent_at,
      consentAt: i.consent_at,
    },
    prospect: { unsubscribedAt: i.prospects?.unsubscribed_at ?? null },
    bookings: bookings.data.map((b) => ({
      id: b.id,
      calUid: b.cal_uid,
      startAt: b.start_at,
      status: b.status,
      closedReason: b.closed_reason,
      closedSignaledAt: b.closed_signaled_at,
      remindersStartedAt: b.reminders_started_at,
      followupStartedAt: b.followup_started_at,
      attendance: b.attendance,
      createdAt: b.created_at,
    })),
    reviews: withBooking
      .filter((r) => r.kind === "review")
      .map((r) => ({
        id: r.id,
        bookingId: r.booking_id,
        messageId: r.message_id,
        resolution: r.resolution,
        timerStartedAt: r.timer_started_at,
        messageSyncedAt: r.message_synced_at,
      })),
    attendancePrompts: withBooking
      .filter((r) => r.kind === "attendance")
      .map((r) => ({ id: r.id, bookingId: r.booking_id, messageId: r.message_id, messageSyncedAt: r.message_synced_at })),
    noShowEmails: noShows.data
      .filter((e): e is typeof e & { booking_id: string } => e.booking_id !== null)
      .map((e) => ({ bookingId: e.booking_id, status: e.status })),
    refusalEmail: email.data?.status ?? null,
    replacementStartAt,
  };
}

// ---------------------------------------------------------------------------
// Avis du consultant (consultant_prompts, kind = review)
// ---------------------------------------------------------------------------

const UNIQUE_REVIEW = "consultant_prompts_one_review_per_booking";

/** Crée l'avis d'une réservation, ou renvoie celui qui existe déjà (un seul par réservation). */
export async function createReviewPrompt(
  input: { inquiryId: string; bookingId: string; dueAt: string; relaunchAt: string | null },
  db: Db = getDb(),
): Promise<{ id: string }> {
  const { data, error } = await db
    .from("consultant_prompts")
    .insert({
      kind: "review",
      inquiry_id: input.inquiryId,
      booking_id: input.bookingId,
      due_at: input.dueAt,
      relaunch_at: input.relaunchAt,
    })
    .select("id")
    .single();
  if (!error) return data;
  if (error.code !== UNIQUE_VIOLATION || !error.message.includes(UNIQUE_REVIEW)) fail("consultant_prompts.insertReview", error);

  const existing = await db
    .from("consultant_prompts")
    .select("id")
    .eq("kind", "review")
    .eq("booking_id", input.bookingId)
    .single();
  if (existing.error) fail("consultant_prompts.findReview", existing.error);
  return existing.data;
}

export async function markReviewTimerStarted(promptId: string, db: Db = getDb()): Promise<void> {
  const { error } = await db
    .from("consultant_prompts")
    .update({ timer_started_at: new Date().toISOString() })
    .eq("id", promptId)
    .is("timer_started_at", null);
  if (error) fail("consultant_prompts.markTimerStarted", error);
}

export type ResolveOutcome = "resolved" | "already_resolved" | "cancelled" | "not_due" | "mismatch" | "not_found";

export interface ResolveResult {
  outcome: ResolveOutcome;
  /** Résolution enregistrée (la sienne, ou celle du gagnant). */
  resolution: PromptResolution | null;
  inquiryId: string | null;
  bookingId: string | null;
}

/**
 * Résolution atomique d'un avis (fonction SQL resolve_review) : un seul
 * gagnant ; le défaut exige l'échéance et la réservation attendue.
 */
export async function resolveReview(
  promptId: string,
  resolution: PromptResolution,
  bookingId: string | null = null,
  db: Db = getDb(),
): Promise<ResolveResult> {
  const { data, error } = await db.rpc("resolve_review", {
    p_prompt_id: promptId,
    p_resolution: resolution,
    ...(bookingId ? { p_booking_id: bookingId } : {}),
  });
  if (error) fail("resolve_review", error);
  const row = data[0];
  if (!row) throw new Error("resolve_review : aucune ligne renvoyée");
  return {
    outcome: row.outcome as ResolveOutcome,
    resolution: row.resolution,
    inquiryId: row.inquiry_id,
    bookingId: row.booking_id,
  };
}

/** Avis complet, pour le minuteur et les messages Telegram. */
export interface ReviewPrompt {
  id: string;
  inquiryId: string;
  prospectId: string;
  bookingId: string;
  messageId: number | null;
  relaunchMessageId: number | null;
  dueAt: string;
  relaunchAt: string | null;
  resolution: PromptResolution | null;
  view: ReviewView;
}

export async function getReviewPrompt(promptId: string, db: Db = getDb()): Promise<ReviewPrompt> {
  const { data, error } = await db
    .from("consultant_prompts")
    .select(
      "id, inquiry_id, booking_id, message_id, relaunch_message_id, due_at, relaunch_at, resolution, " +
        "inquiries (prospect_id, reason, summary, answers, reason_code, alternative, prospects (name, email, company, role, website)), " +
        "bookings (start_at)",
    )
    .eq("id", promptId)
    .eq("kind", "review")
    .single<{
      id: string;
      inquiry_id: string;
      booking_id: string;
      message_id: number | null;
      relaunch_message_id: number | null;
      due_at: string;
      relaunch_at: string | null;
      resolution: PromptResolution | null;
      inquiries: {
        prospect_id: string;
        reason: string | null;
        summary: string | null;
        answers: Json;
        reason_code: ReviewView["refusal"]["reasonCode"];
        alternative: AlternativeKind | null;
        prospects: ReviewView["prospect"];
      };
      bookings: { start_at: string };
    }>();
  if (error) fail("consultant_prompts.getReview", error);
  const inquiry = data.inquiries;
  return {
    id: data.id,
    inquiryId: data.inquiry_id,
    prospectId: inquiry.prospect_id,
    bookingId: data.booking_id,
    messageId: data.message_id,
    relaunchMessageId: data.relaunch_message_id,
    dueAt: data.due_at,
    relaunchAt: data.relaunch_at,
    resolution: data.resolution,
    view: {
      promptId: data.id,
      prospect: inquiry.prospects,
      startAt: data.bookings.start_at,
      dueAt: data.due_at,
      reason: inquiry.reason,
      summary: inquiry.summary,
      answers: inquiry.answers as unknown as Answers,
      refusal: { reasonCode: inquiry.reason_code, alternative: inquiry.alternative },
    },
  };
}

export async function setPromptMessage(
  promptId: string,
  field: "message_id" | "relaunch_message_id",
  messageId: number,
  db: Db = getDb(),
): Promise<void> {
  const patch = field === "message_id" ? { message_id: messageId } : { relaunch_message_id: messageId };
  const { error } = await db.from("consultant_prompts").update(patch).eq("id", promptId);
  if (error) fail("consultant_prompts.setMessage", error);
}

export async function markPromptSynced(promptId: string, db: Db = getDb()): Promise<void> {
  const { error } = await db
    .from("consultant_prompts")
    .update({ message_synced_at: new Date().toISOString() })
    .eq("id", promptId)
    .is("message_synced_at", null);
  if (error) fail("consultant_prompts.markSynced", error);
}

/** Alerte au consultant (échec définitif d'un traitement), pour l'audit. */
export async function createAlertPrompt(
  input: { inquiryId: string | null; bookingId: string | null },
  db: Db = getDb(),
): Promise<{ id: string }> {
  const { data, error } = await db
    .from("consultant_prompts")
    .insert({ kind: "alert", inquiry_id: input.inquiryId, booking_id: input.bookingId })
    .select("id")
    .single();
  if (error) fail("consultant_prompts.insertAlert", error);
  return data;
}

// ---------------------------------------------------------------------------
// Rappels
// ---------------------------------------------------------------------------

/** Réservation telle que la lisent les rappels. Dates en ISO 8601. */
export interface ReminderBooking {
  id: string;
  inquiryId: string;
  prospectId: string;
  calUid: string;
  startAt: string;
  endAt: string;
  status: BookingStatus;
  closedReason: BookingClosedReason | null;
  meetingUrl: string | null;
  /** Date de la réservation (ingestion). */
  createdAt: string;
}

export async function getReminderBooking(bookingId: string, db: Db = getDb()): Promise<ReminderBooking> {
  const { data, error } = await db
    .from("bookings")
    .select("id, inquiry_id, cal_uid, start_at, end_at, status, closed_reason, meeting_url, created_at, inquiries (prospect_id)")
    .eq("id", bookingId)
    .single();
  if (error) fail("bookings.getReminder", error);
  if (!data.inquiries) throw new Error(`Réservation ${bookingId} sans demande`);
  return {
    id: data.id,
    inquiryId: data.inquiry_id,
    prospectId: data.inquiries.prospect_id,
    calUid: data.cal_uid,
    startAt: data.start_at,
    endAt: data.end_at,
    status: data.status,
    closedReason: data.closed_reason,
    meetingUrl: data.meeting_url,
    createdAt: data.created_at,
  };
}

// ---------------------------------------------------------------------------
// Désinscription avec rendez-vous prévu
// ---------------------------------------------------------------------------

/** Rendez-vous ouvert et à venir d'un prospect, pour l'annonce au consultant. */
export interface UpcomingBooking {
  bookingId: string;
  inquiryId: string;
  startAt: string;
  prospect: { name: string | null; email: string; company: string | null };
}

export async function findUpcomingBookings(prospectId: string, now: Date, db: Db = getDb()): Promise<UpcomingBooking[]> {
  const { data, error } = await db
    .from("bookings")
    .select("id, inquiry_id, start_at, inquiries!inner (prospect_id, prospects (name, email, company))")
    .eq("inquiries.prospect_id", prospectId)
    .is("closed_reason", null)
    .in("status", ["pending", "accepted"])
    .gt("start_at", now.toISOString())
    .order("start_at", { ascending: true });
  if (error) fail("bookings.findUpcoming", error);
  return data.flatMap((row) => {
    const prospect = row.inquiries?.prospects;
    if (!prospect) return [];
    return [
      {
        bookingId: row.id,
        inquiryId: row.inquiry_id,
        startAt: row.start_at,
        prospect: { name: prospect.name, email: prospect.email, company: prospect.company },
      },
    ];
  });
}

const UNIQUE_OPT_OUT = "consultant_prompts_one_opt_out_notice_per_booking";

/** Annonce de désinscription d'une réservation (une seule), avec l'id de son message s'il est déjà parti. */
export async function createOptOutNotice(
  input: { inquiryId: string; bookingId: string },
  db: Db = getDb(),
): Promise<{ id: string; messageId: number | null }> {
  const { data, error } = await db
    .from("consultant_prompts")
    .insert({ kind: "opt_out_notice", inquiry_id: input.inquiryId, booking_id: input.bookingId })
    .select("id, message_id")
    .single();
  if (!error) return { id: data.id, messageId: data.message_id };
  if (error.code !== UNIQUE_VIOLATION || !error.message.includes(UNIQUE_OPT_OUT)) fail("consultant_prompts.insertOptOut", error);

  const existing = await db
    .from("consultant_prompts")
    .select("id, message_id")
    .eq("kind", "opt_out_notice")
    .eq("booking_id", input.bookingId)
    .single();
  if (existing.error) fail("consultant_prompts.findOptOut", existing.error);
  return { id: existing.data.id, messageId: existing.data.message_id };
}

// ---------------------------------------------------------------------------
// Fiche avant l'appel (briefs, consultant_prompts kind = brief_notice)
// ---------------------------------------------------------------------------

/** Demande passée du prospect, pour l'historique de la fiche. */
export interface BriefHistoryEntry {
  receivedAt: string;
  source: InquirySource;
  status: InquiryStatus;
  decidedBy: DecisionAuthor | null;
  reasonCode: ReasonCode | null;
  /** Dernier rendez-vous de cette demande, et sa présence renseignée. */
  startAt: string | null;
  attendance: Attendance | null;
}

/** Ce que montre la fiche : le rendez-vous, le prospect, la demande et l'historique. */
export interface BriefSubject {
  bookingId: string;
  inquiryId: string;
  startAt: string;
  meetingUrl: string | null;
  source: InquirySource;
  decidedBy: DecisionAuthor | null;
  reason: string | null;
  summary: string | null;
  prospect: { name: string | null; email: string; company: string | null; website: string | null; role: string | null };
  answers: Answers;
  /** Rendez-vous direct sans réponses : date de la demande précédente dont viennent les réponses ; sinon null. */
  answersFrom: string | null;
  /** 5 demandes précédentes au plus, de la plus récente à la plus ancienne. */
  history: BriefHistoryEntry[];
}

const HISTORY_LIMIT = 5;

function hasAnswers(answers: Answers | null | undefined): answers is Answers {
  return !!answers && Object.values(answers).some((value) => typeof value === "string" && value.trim() !== "");
}

export async function getBriefSubject(bookingId: string, db: Db = getDb()): Promise<BriefSubject> {
  const { data, error } = await db
    .from("bookings")
    .select(
      "id, start_at, meeting_url, inquiries (id, prospect_id, source, decided_by, reason, summary, answers, received_at, prospects (name, email, company, website, role))",
    )
    .eq("id", bookingId)
    .single();
  if (error) fail("bookings.getBriefSubject", error);
  const inquiry = data.inquiries;
  const prospect = inquiry?.prospects;
  if (!inquiry || !prospect) throw new Error(`Réservation ${bookingId} sans demande ni prospect`);

  const previous = await db
    .from("inquiries")
    .select("id, source, status, decided_by, reason_code, received_at, answers, bookings (start_at, attendance, created_at)")
    .eq("prospect_id", inquiry.prospect_id)
    .neq("id", inquiry.id)
    .lt("received_at", inquiry.received_at)
    .order("received_at", { ascending: false })
    .limit(HISTORY_LIMIT);
  if (previous.error) fail("inquiries.getBriefHistory", previous.error);

  const own = inquiry.answers as unknown as Answers;
  const donor = hasAnswers(own)
    ? null
    : previous.data.find((row) => hasAnswers(row.answers as unknown as Answers)) ?? null;

  return {
    bookingId: data.id,
    inquiryId: inquiry.id,
    startAt: data.start_at,
    meetingUrl: data.meeting_url,
    source: inquiry.source,
    decidedBy: inquiry.decided_by,
    reason: inquiry.reason,
    summary: inquiry.summary,
    prospect: {
      name: prospect.name,
      email: prospect.email,
      company: prospect.company,
      website: prospect.website,
      role: prospect.role,
    },
    answers: donor ? (donor.answers as unknown as Answers) : own,
    answersFrom: donor?.received_at ?? null,
    history: previous.data.map((row) => {
      const last = [...row.bookings].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      return {
        receivedAt: row.received_at,
        source: row.source,
        status: row.status,
        decidedBy: row.decided_by,
        reasonCode: row.reason_code,
        startAt: last?.start_at ?? null,
        attendance: last?.attendance ?? null,
      };
    }),
  };
}

/** Fiche préparée (une par réservation). */
export interface BriefRecord {
  bookingId: string;
  inquiryId: string;
  generator: string;
  summaryLine: string | null;
  questions: string[];
  companyNotes: string | null;
  companyUrl: string | null;
  error: string | null;
  preparedAt: string;
}

const BRIEF_COLUMNS = "booking_id, inquiry_id, generator, summary_line, questions, company_notes, company_url, error, prepared_at";

type BriefRow = {
  booking_id: string;
  inquiry_id: string;
  generator: string;
  summary_line: string | null;
  questions: Json;
  company_notes: string | null;
  company_url: string | null;
  error: string | null;
  prepared_at: string;
};

function toBriefRecord(row: BriefRow): BriefRecord {
  return {
    bookingId: row.booking_id,
    inquiryId: row.inquiry_id,
    generator: row.generator,
    summaryLine: row.summary_line,
    questions: Array.isArray(row.questions) ? row.questions.filter((q): q is string => typeof q === "string") : [],
    companyNotes: row.company_notes,
    companyUrl: row.company_url,
    error: row.error,
    preparedAt: row.prepared_at,
  };
}

export async function getBrief(bookingId: string, db: Db = getDb()): Promise<BriefRecord | null> {
  const { data, error } = await db.from("briefs").select(BRIEF_COLUMNS).eq("booking_id", bookingId).maybeSingle();
  if (error) fail("briefs.get", error);
  return data ? toBriefRecord(data) : null;
}

/** Enregistre la fiche ; si elle existe déjà (nouvel essai), la première est gardée et renvoyée. */
export async function insertBrief(
  input: Omit<BriefRecord, "preparedAt"> & { output: Json | null },
  db: Db = getDb(),
): Promise<BriefRecord> {
  const { error } = await db.from("briefs").upsert(
    {
      booking_id: input.bookingId,
      inquiry_id: input.inquiryId,
      generator: input.generator,
      summary_line: input.summaryLine,
      questions: input.questions,
      company_notes: input.companyNotes,
      company_url: input.companyUrl,
      error: input.error,
      output: input.output,
    },
    { onConflict: "booking_id", ignoreDuplicates: true },
  );
  if (error) fail("briefs.insert", error);
  const brief = await getBrief(input.bookingId, db);
  if (!brief) throw new Error(`Fiche de ${input.bookingId} introuvable après insertion`);
  return brief;
}

const UNIQUE_BOOKING_PROMPT = {
  attendance: "consultant_prompts_one_attendance_per_booking",
  brief_notice: "consultant_prompts_one_brief_notice_per_booking",
} as const;

/** Message unique d'une réservation (présence, annonce de la fiche), avec l'id de son message s'il est déjà parti. */
async function createBookingPrompt(
  kind: keyof typeof UNIQUE_BOOKING_PROMPT,
  input: { inquiryId: string; bookingId: string },
  db: Db,
): Promise<{ id: string; messageId: number | null }> {
  const { data, error } = await db
    .from("consultant_prompts")
    .insert({ kind, inquiry_id: input.inquiryId, booking_id: input.bookingId })
    .select("id, message_id")
    .single();
  if (!error) return { id: data.id, messageId: data.message_id };
  if (error.code !== UNIQUE_VIOLATION || !error.message.includes(UNIQUE_BOOKING_PROMPT[kind])) {
    fail(`consultant_prompts.insert:${kind}`, error);
  }

  const existing = await db
    .from("consultant_prompts")
    .select("id, message_id")
    .eq("kind", kind)
    .eq("booking_id", input.bookingId)
    .single();
  if (existing.error) fail(`consultant_prompts.find:${kind}`, existing.error);
  return { id: existing.data.id, messageId: existing.data.message_id };
}

/** Annonce Telegram de la fiche (une par réservation). */
export function createBriefNotice(input: { inquiryId: string; bookingId: string }, db: Db = getDb()) {
  return createBookingPrompt("brief_notice", input, db);
}

// ---------------------------------------------------------------------------
// Présence après l'appel (consultant_prompts kind = attendance, record_attendance)
// ---------------------------------------------------------------------------

/** Question de présence (une par réservation). */
export function createAttendancePrompt(input: { inquiryId: string; bookingId: string }, db: Db = getDb()) {
  return createBookingPrompt("attendance", input, db);
}

/** Ce qu'affiche la question de présence, avant et après le clic. */
export interface AttendanceView {
  prospect: { name: string | null; email: string; company: string | null };
  startAt: string;
  attendance: Attendance | null;
  /** Sort de l'email « Absent », null s'il n'a pas été tenté. */
  noShowEmail: EmailStatus | null;
}

export interface AttendancePrompt {
  id: string;
  inquiryId: string;
  bookingId: string;
  messageId: number | null;
  messageSyncedAt: string | null;
  view: AttendanceView;
}

export async function getAttendancePrompt(promptId: string, db: Db = getDb()): Promise<AttendancePrompt> {
  const { data, error } = await db
    .from("consultant_prompts")
    .select(
      "id, inquiry_id, booking_id, message_id, message_synced_at, bookings (start_at, attendance, inquiries (prospects (name, email, company)))",
    )
    .eq("id", promptId)
    .eq("kind", "attendance")
    .single();
  if (error) fail("consultant_prompts.getAttendance", error);
  const booking = data.bookings;
  const prospect = booking?.inquiries?.prospects;
  if (!booking || !prospect || !data.inquiry_id || !data.booking_id) {
    throw new Error(`Question de présence ${promptId} sans réservation ni prospect`);
  }
  const email = await db
    .from("outbound_emails")
    .select("status")
    .eq("idempotency_key", noShowKey(data.booking_id))
    .maybeSingle();
  if (email.error) fail("outbound_emails.getNoShow", email.error);
  return {
    id: data.id,
    inquiryId: data.inquiry_id,
    bookingId: data.booking_id,
    messageId: data.message_id,
    messageSyncedAt: data.message_synced_at,
    view: {
      prospect: { name: prospect.name, email: prospect.email, company: prospect.company },
      startAt: booking.start_at,
      attendance: booking.attendance,
      noShowEmail: email.data?.status ?? null,
    },
  };
}

export type AttendanceOutcome = "recorded" | "already_recorded" | "cancelled" | "not_found";

export interface AttendanceResult {
  outcome: AttendanceOutcome;
  /** Présence retenue (le premier choix si déjà renseignée). */
  attendance: Attendance | null;
  inquiryId: string | null;
  bookingId: string | null;
}

/** Clic sur un bouton de présence : le premier l'emporte, définitivement. */
export async function recordAttendance(promptId: string, attendance: Attendance, db: Db = getDb()): Promise<AttendanceResult> {
  const { data, error } = await db.rpc("record_attendance", { p_prompt_id: promptId, p_attendance: attendance }).single();
  if (error) fail("record_attendance", error);
  return {
    outcome: data.outcome as AttendanceOutcome,
    attendance: data.attendance,
    inquiryId: data.inquiry_id,
    bookingId: data.booking_id,
  };
}


// ---------------------------------------------------------------------------
// Récap de la semaine
// ---------------------------------------------------------------------------

/** Ce que le récap compte sur la fenêtre [from, to) : demandes reçues, avis demandés, rendez-vous terminés. */
export async function getRecapData(window: { from: string; to: string }, db: Db = getDb()): Promise<RecapData> {
  const [inquiries, reviews, meetings] = await Promise.all([
    db
      .from("inquiries")
      .select(
        "id, prospect_id, source, status, decided_by, decided_at, reason_code, reason, received_at, verdict_sent_at, prospects (name, email, company, unsubscribed_at)",
      )
      .gte("received_at", window.from)
      .lt("received_at", window.to)
      .order("received_at", { ascending: true }),
    db
      .from("consultant_prompts")
      .select("id", { count: "exact", head: true })
      .eq("kind", "review")
      .gte("created_at", window.from)
      .lt("created_at", window.to),
    db
      .from("bookings")
      .select("attendance")
      .gte("end_at", window.from)
      .lt("end_at", window.to)
      .or("attendance.not.is.null,and(status.eq.accepted,closed_reason.is.null)"),
  ]);
  if (inquiries.error) fail("inquiries.getRecap", inquiries.error);
  if (reviews.error) fail("consultant_prompts.getRecap", reviews.error);
  if (meetings.error) fail("bookings.getRecap", meetings.error);

  // Dernière demande de chaque prospect, pour écarter ceux qui sont revenus depuis.
  const prospectIds = [...new Set(inquiries.data.map((row) => row.prospect_id))];
  const lastReceived = new Map<string, string>();
  if (prospectIds.length > 0) {
    const all = await db.from("inquiries").select("prospect_id, received_at").in("prospect_id", prospectIds);
    if (all.error) fail("inquiries.getRecapLatest", all.error);
    for (const row of all.data) {
      const current = lastReceived.get(row.prospect_id);
      if (!current || Date.parse(row.received_at) > Date.parse(current)) lastReceived.set(row.prospect_id, row.received_at);
    }
  }

  return {
    inquiries: inquiries.data.map((row) => {
      const prospect = row.prospects;
      if (!prospect) throw new Error(`Demande ${row.id} sans prospect`);
      return {
        id: row.id,
        source: row.source,
        status: row.status,
        decidedBy: row.decided_by,
        decidedAt: row.decided_at,
        reasonCode: row.reason_code,
        reason: row.reason,
        receivedAt: row.received_at,
        verdictSentAt: row.verdict_sent_at,
        prospect: {
          name: prospect.name,
          email: prospect.email,
          company: prospect.company,
          unsubscribedAt: prospect.unsubscribed_at,
          lastReceivedAt: lastReceived.get(row.prospect_id) ?? row.received_at,
        },
      };
    }),
    reviewsRequested: reviews.count ?? 0,
    meetings: meetings.data.map((row) => ({ attendance: row.attendance })),
  };
}
