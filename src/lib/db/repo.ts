import type { PostgrestError } from "@supabase/supabase-js";
import type { IngestInput } from "@/lib/cal/payload";
import type { Decision } from "@/lib/domain/decision";
import type {
  AlternativeKind,
  Answers,
  BookingClosedReason,
  BookingStatus,
  EmailRefusalReason,
  EmailStatus,
  InquiryStatus,
  PromptResolution,
  WebhookSource,
  WebhookStatus,
} from "@/lib/domain/types";
import type { EmailRecord, EmailStore, Recipient } from "@/lib/email/gateway";
import { verdictKey } from "@/lib/email/keys";
import type { ReviewView } from "@/lib/telegram/messages";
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

/** Ce que lit l'analyse d'une demande, avec son statut (seule une demande en attente est analysée). */
export interface InquiryForAnalysis {
  status: InquiryStatus;
  answers: Answers;
  company: string | null;
  role: string | null;
  website: string | null;
}

export async function getInquiryForAnalysis(inquiryId: string, db: Db = getDb()): Promise<InquiryForAnalysis> {
  const { data, error } = await db
    .from("inquiries")
    .select("status, answers, prospects (company, role, website)")
    .eq("id", inquiryId)
    .single();
  if (error) fail("inquiries.getForAnalysis", error);
  return {
    status: data.status,
    answers: data.answers as unknown as Answers,
    company: data.prospects?.company ?? null,
    role: data.prospects?.role ?? null,
    website: data.prospects?.website ?? null,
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
  /** Statut de l'email de refus (clé de verdict), null s'il n'a jamais été tenté. */
  refusalEmail: EmailStatus | null;
  /** Demande remplacée : début de la réservation ouverte de la remplaçante. */
  replacementStartAt: string | null;
}

export async function getReconcileState(inquiryId: string, db: Db = getDb()): Promise<ReconcileState> {
  const now = new Date().toISOString();
  const [inquiry, bookings, reviews, email] = await Promise.all([
    db
      .from("inquiries")
      .select("id, prospect_id, status, alternative, received_at, verdict_sent_at, consent_at, replaced_by_id, prospects (unsubscribed_at)")
      .eq("id", inquiryId)
      .single(),
    db
      .from("bookings")
      .select("id, cal_uid, start_at, status, closed_reason, closed_signaled_at, reminders_started_at, created_at")
      .eq("inquiry_id", inquiryId)
      .order("created_at", { ascending: true }),
    db
      .from("consultant_prompts")
      .select("id, booking_id, message_id, resolution, timer_started_at, message_synced_at")
      .eq("inquiry_id", inquiryId)
      .eq("kind", "review"),
    db.from("outbound_emails").select("status").eq("idempotency_key", verdictKey(inquiryId)).maybeSingle(),
  ]);
  if (inquiry.error) fail("inquiries.getReconcileState", inquiry.error);
  if (bookings.error) fail("bookings.getReconcileState", bookings.error);
  if (reviews.error) fail("consultant_prompts.getReconcileState", reviews.error);
  if (email.error) fail("outbound_emails.getReconcileState", email.error);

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
      createdAt: b.created_at,
    })),
    reviews: reviews.data
      .filter((r): r is typeof r & { booking_id: string } => r.booking_id !== null)
      .map((r) => ({
        id: r.id,
        bookingId: r.booking_id,
        messageId: r.message_id,
        resolution: r.resolution,
        timerStartedAt: r.timer_started_at,
        messageSyncedAt: r.message_synced_at,
      })),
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
  status: BookingStatus;
  closedReason: BookingClosedReason | null;
  meetingUrl: string | null;
  /** Date de la réservation (ingestion). */
  createdAt: string;
}

export async function getReminderBooking(bookingId: string, db: Db = getDb()): Promise<ReminderBooking> {
  const { data, error } = await db
    .from("bookings")
    .select("id, inquiry_id, cal_uid, start_at, status, closed_reason, meeting_url, created_at, inquiries (prospect_id)")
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
