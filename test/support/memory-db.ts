/**
 * Base en mémoire pour les tests (sans réseau ni base) : mêmes signatures que
 * src/lib/db/repo.ts, et même sémantique que les fonctions SQL
 * (ingest_booking_request, close_booking, resolve_review), elles-mêmes
 * testées en pgTAP (supabase/tests). L'horloge est réglable.
 */
import type { IngestInput } from "@/lib/cal/payload";
import type { Json } from "@/lib/db/database.types";
import type {
  BookingRef,
  CloseResult,
  ReminderBooking,
  UpcomingBooking,
  IngestResult,
  InquiryForAnalysis,
  ReconcileState,
  ResolveResult,
  ReviewPrompt,
  WebhookEventRef,
} from "@/lib/db/repo";
import type { Decision } from "@/lib/domain/decision";
import type {
  AlternativeKind,
  Answers,
  BookingClosedReason,
  BookingStatus,
  DecisionAuthor,
  EmailKind,
  EmailRefusalReason,
  EmailStatus,
  InquiryStatus,
  PromptKind,
  PromptResolution,
  ReasonCode,
  WebhookSource,
  WebhookStatus,
} from "@/lib/domain/types";
import type { EmailRecord, EmailStore, Recipient } from "@/lib/email/gateway";
import { verdictKey } from "@/lib/email/keys";

export interface ProspectRow {
  id: string;
  email: string;
  name: string | null;
  company: string | null;
  website: string | null;
  role: string | null;
  unsubscribedAt: string | null;
}

export interface InquiryRow {
  id: string;
  prospectId: string;
  status: InquiryStatus;
  decidedBy: DecisionAuthor | null;
  reasonCode: ReasonCode | null;
  reason: string | null;
  summary: string | null;
  alternative: AlternativeKind | null;
  answers: Answers;
  consentAt: string | null;
  receivedAt: string;
  decidedAt: string | null;
  verdictSentAt: string | null;
  isActive: boolean;
  replacedById: string | null;
}

export interface BookingRow {
  id: string;
  inquiryId: string;
  calUid: string;
  startAt: string;
  endAt: string;
  status: BookingStatus;
  meetingUrl: string | null;
  rescheduledFromId: string | null;
  closedReason: BookingClosedReason | null;
  closedAt: string | null;
  closedSignaledAt: string | null;
  remindersStartedAt: string | null;
  createdAt: string;
}

export interface PromptRow {
  id: string;
  kind: PromptKind;
  inquiryId: string | null;
  bookingId: string | null;
  messageId: number | null;
  relaunchMessageId: number | null;
  dueAt: string | null;
  relaunchAt: string | null;
  timerStartedAt: string | null;
  resolution: PromptResolution | null;
  resolvedAt: string | null;
  messageSyncedAt: string | null;
  createdAt: string;
}

export interface EmailRow extends EmailRecord {
  key: string;
  inquiryId: string;
  error: string | null;
}

export interface WebhookRow {
  id: string;
  source: WebhookSource;
  externalId: string;
  triggerEvent: string | null;
  payload: Json | null;
  status: WebhookStatus;
  error: string | null;
  receivedAt: string;
}

export class UniqueViolation extends Error {
  readonly code = "23505";
}

export class MemoryDb {
  clock = new Date("2026-11-23T10:15:00.000Z");
  private seq = 0;

  prospects = new Map<string, ProspectRow>();
  inquiries = new Map<string, InquiryRow>();
  bookings = new Map<string, BookingRow>();
  prompts = new Map<string, PromptRow>();
  emails = new Map<string, EmailRow>();
  webhookEvents = new Map<string, WebhookRow>();

  /** Identifiant au format uuid, déterministe. */
  nextId(): string {
    this.seq += 1;
    return `00000000-0000-4000-8000-${String(this.seq).padStart(12, "0")}`;
  }

  now(): string {
    return this.clock.toISOString();
  }

  advance(ms: number): void {
    this.clock = new Date(this.clock.getTime() + ms);
  }

  setClock(at: Date | string): void {
    this.clock = new Date(at);
  }

  // -------------------------------------------------------------------------
  // Lectures pratiques pour les tests
  // -------------------------------------------------------------------------

  inquiry(id: string): InquiryRow {
    const row = this.inquiries.get(id);
    if (!row) throw new Error(`demande ${id} inconnue`);
    return row;
  }

  booking(id: string): BookingRow {
    const row = this.bookings.get(id);
    if (!row) throw new Error(`réservation ${id} inconnue`);
    return row;
  }

  bookingByUid(calUid: string): BookingRow {
    const row = [...this.bookings.values()].find((b) => b.calUid === calUid);
    if (!row) throw new Error(`réservation ${calUid} inconnue`);
    return row;
  }

  prompt(id: string): PromptRow {
    const row = this.prompts.get(id);
    if (!row) throw new Error(`avis ${id} inconnu`);
    return row;
  }

  reviewOf(bookingId: string): PromptRow | undefined {
    return [...this.prompts.values()].find((p) => p.kind === "review" && p.bookingId === bookingId);
  }

  emailsOfKind(kind: EmailKind): EmailRow[] {
    return [...this.emails.values()].filter((e) => e.kind === kind);
  }

  // -------------------------------------------------------------------------
  // webhook_events
  // -------------------------------------------------------------------------

  addWebhookEvent(payload: unknown, triggerEvent = "BOOKING_REQUESTED", source: WebhookSource = "cal"): string {
    const id = this.nextId();
    this.webhookEvents.set(id, {
      id,
      source,
      externalId: `${triggerEvent}:${id}`,
      triggerEvent,
      payload: payload as Json,
      status: "dispatched",
      error: null,
      receivedAt: this.now(),
    });
    return id;
  }

  insertWebhookEvent = async (input: {
    source?: WebhookSource;
    externalId: string;
    triggerEvent: string;
    payload: Json | null;
    status: WebhookStatus;
  }): Promise<WebhookEventRef | null> => {
    const source = input.source ?? "cal";
    const exists = [...this.webhookEvents.values()].some((w) => w.source === source && w.externalId === input.externalId);
    if (exists) return null;
    const id = this.nextId();
    this.webhookEvents.set(id, {
      id,
      source,
      externalId: input.externalId,
      triggerEvent: input.triggerEvent,
      payload: input.payload,
      status: input.status,
      error: null,
      receivedAt: this.now(),
    });
    return { id, status: input.status };
  };

  findWebhookEvent = async (externalId: string, source: WebhookSource = "cal"): Promise<WebhookEventRef | null> => {
    const row = [...this.webhookEvents.values()].find((w) => w.source === source && w.externalId === externalId);
    return row ? { id: row.id, status: row.status } : null;
  };

  getWebhookEvent = async (id: string) => {
    const row = this.webhookEvents.get(id);
    if (!row) throw new Error(`webhook ${id} inconnu`);
    return { id, status: row.status, triggerEvent: row.triggerEvent, payload: row.payload, receivedAt: row.receivedAt };
  };

  markWebhookEvent = async (id: string, patch: { status: WebhookStatus; error?: string | null }): Promise<void> => {
    const row = this.webhookEvents.get(id);
    if (!row) throw new Error(`webhook ${id} inconnu`);
    row.status = patch.status;
    if (patch.error !== undefined) row.error = patch.error;
  };

  // -------------------------------------------------------------------------
  // Ingestion (ingest_booking_request)
  // -------------------------------------------------------------------------

  ingestBookingRequest = async (input: IngestInput): Promise<IngestResult> => {
    const existing = [...this.bookings.values()].find((b) => b.calUid === input.cal_uid);
    if (existing) {
      const inquiry = this.inquiry(existing.inquiryId);
      const replaced = [...this.inquiries.values()].find((i) => i.replacedById === inquiry.id);
      return {
        prospectId: inquiry.prospectId,
        inquiryId: inquiry.id,
        bookingId: existing.id,
        inquiryStatus: inquiry.status,
        created: false,
        mode: "existing",
        replacedInquiryId: replaced?.id ?? null,
        rescheduledFromId: existing.rescheduledFromId,
      };
    }

    if (input.reschedule_uid && input.reschedule_uid !== input.cal_uid) {
      const from = [...this.bookings.values()].find((b) => b.calUid === input.reschedule_uid);
      const inquiry = from ? this.inquiry(from.inquiryId) : null;
      if (from && inquiry?.isActive) {
        from.closedReason ??= "rescheduled";
        from.closedAt ??= this.now();
        from.status = "cancelled";
        const booking = this.insertBooking(inquiry.id, input, from.id);
        return {
          prospectId: inquiry.prospectId,
          inquiryId: inquiry.id,
          bookingId: booking.id,
          inquiryStatus: inquiry.status,
          created: true,
          mode: "rescheduled",
          replacedInquiryId: null,
          rescheduledFromId: from.id,
        };
      }
    }

    let prospect = [...this.prospects.values()].find((p) => p.email.toLowerCase() === input.email.toLowerCase());
    if (!prospect) {
      prospect = {
        id: this.nextId(),
        email: input.email,
        name: input.name,
        company: input.company,
        website: input.website,
        role: input.role,
        unsubscribedAt: null,
      };
      this.prospects.set(prospect.id, prospect);
    } else {
      prospect.name = input.name ?? prospect.name;
      prospect.company = input.company ?? prospect.company;
      prospect.website = input.website ?? prospect.website;
      prospect.role = input.role ?? prospect.role;
    }

    const previous = [...this.inquiries.values()].find((i) => i.prospectId === prospect.id && i.isActive);
    if (previous) previous.isActive = false;

    const inquiry: InquiryRow = {
      id: this.nextId(),
      prospectId: prospect.id,
      status: "pending",
      decidedBy: null,
      reasonCode: null,
      reason: null,
      summary: null,
      alternative: null,
      answers: input.answers,
      consentAt: input.consent_at,
      receivedAt: input.received_at,
      decidedAt: null,
      verdictSentAt: null,
      isActive: true,
      replacedById: null,
    };
    this.inquiries.set(inquiry.id, inquiry);

    if (previous) {
      const upcoming = [...this.bookings.values()].filter(
        (b) => b.inquiryId === previous.id && b.closedReason === null && Date.parse(b.startAt) > this.clock.getTime(),
      );
      for (const booking of upcoming) {
        booking.closedReason = "replaced";
        booking.closedAt = this.now();
      }
      previous.replacedById = inquiry.id;
      if (upcoming.length > 0) previous.status = "replaced";
    }

    const booking = this.insertBooking(inquiry.id, input, null);
    return {
      prospectId: prospect.id,
      inquiryId: inquiry.id,
      bookingId: booking.id,
      inquiryStatus: inquiry.status,
      created: true,
      mode: "created",
      replacedInquiryId: previous?.id ?? null,
      rescheduledFromId: null,
    };
  };

  private insertBooking(inquiryId: string, input: IngestInput, rescheduledFromId: string | null): BookingRow {
    const open = [...this.bookings.values()].some((b) => b.inquiryId === inquiryId && b.closedReason === null);
    if (open) throw new UniqueViolation("bookings_one_open_per_inquiry");
    const booking: BookingRow = {
      id: this.nextId(),
      inquiryId,
      calUid: input.cal_uid,
      startAt: input.start_at,
      endAt: input.end_at,
      status: input.status ?? "pending",
      meetingUrl: input.meeting_url,
      rescheduledFromId,
      closedReason: null,
      closedAt: null,
      closedSignaledAt: null,
      remindersStartedAt: null,
      createdAt: this.now(),
    };
    this.bookings.set(booking.id, booking);
    return booking;
  }

  // -------------------------------------------------------------------------
  // Demandes et réservations
  // -------------------------------------------------------------------------

  getInquiryForAnalysis = async (inquiryId: string): Promise<InquiryForAnalysis> => {
    const inquiry = this.inquiry(inquiryId);
    const prospect = this.prospects.get(inquiry.prospectId)!;
    return {
      status: inquiry.status,
      answers: inquiry.answers,
      company: prospect.company,
      role: prospect.role,
      website: prospect.website,
    };
  };

  recordDecision = async (inquiryId: string, decision: Decision): Promise<boolean> => {
    const inquiry = this.inquiry(inquiryId);
    if (inquiry.status !== "pending") return false;
    Object.assign(inquiry, {
      status: decision.status,
      decidedBy: decision.decidedBy,
      reasonCode: decision.reasonCode,
      reason: decision.reason,
      summary: decision.summary,
      alternative: decision.alternative,
      decidedAt: decision.status === "in_review" ? null : this.now(),
    });
    return true;
  };

  markVerdictSent = async (inquiryId: string): Promise<void> => {
    this.inquiry(inquiryId).verdictSentAt ??= this.now();
  };

  findBookingByCalUid = async (calUid: string): Promise<BookingRef | null> => {
    const booking = [...this.bookings.values()].find((b) => b.calUid === calUid);
    return booking
      ? { id: booking.id, inquiryId: booking.inquiryId, status: booking.status, closedReason: booking.closedReason }
      : null;
  };

  markBookingAccepted = async (bookingId: string, meetingUrl: string | null): Promise<void> => {
    const booking = this.booking(bookingId);
    if (booking.status !== "pending") return;
    booking.status = "accepted";
    if (meetingUrl) booking.meetingUrl = meetingUrl;
  };

  setMeetingUrl = async (bookingId: string, meetingUrl: string): Promise<void> => {
    this.booking(bookingId).meetingUrl = meetingUrl;
  };

  closeBooking = async (calUid: string, reason: BookingClosedReason, status: BookingStatus): Promise<CloseResult | null> => {
    const booking = [...this.bookings.values()].find((b) => b.calUid === calUid);
    if (!booking) return null;
    const previous = booking.closedReason;
    booking.closedReason ??= reason;
    booking.closedAt ??= this.now();
    booking.status = status;
    return { bookingId: booking.id, inquiryId: booking.inquiryId, closedReason: booking.closedReason, newlyClosed: previous === null };
  };

  markRemindersStarted = async (bookingId: string): Promise<void> => {
    this.booking(bookingId).remindersStartedAt ??= this.now();
  };

  markClosedSignaled = async (bookingId: string): Promise<void> => {
    this.booking(bookingId).closedSignaledAt ??= this.now();
  };

  getReconcileState = async (inquiryId: string): Promise<ReconcileState> => {
    const inquiry = this.inquiry(inquiryId);
    const prospect = this.prospects.get(inquiry.prospectId)!;
    const bookings = [...this.bookings.values()].filter((b) => b.inquiryId === inquiryId);
    const reviews = [...this.prompts.values()].filter((p) => p.kind === "review" && p.inquiryId === inquiryId);
    const email = [...this.emails.values()].find((e) => e.key === verdictKey(inquiryId));
    const replacement = inquiry.replacedById
      ? [...this.bookings.values()].find((b) => b.inquiryId === inquiry.replacedById && b.closedReason === null)
      : undefined;
    return structuredClone({
      now: this.now(),
      inquiry: {
        id: inquiry.id,
        prospectId: inquiry.prospectId,
        status: inquiry.status,
        alternative: inquiry.alternative,
        receivedAt: inquiry.receivedAt,
        verdictSentAt: inquiry.verdictSentAt,
        consentAt: inquiry.consentAt,
      },
      prospect: { unsubscribedAt: prospect.unsubscribedAt },
      bookings: bookings.map((b) => ({
        id: b.id,
        calUid: b.calUid,
        startAt: b.startAt,
        status: b.status,
        closedReason: b.closedReason,
        closedSignaledAt: b.closedSignaledAt,
        remindersStartedAt: b.remindersStartedAt,
        createdAt: b.createdAt,
      })),
      reviews: reviews.map((p) => ({
        id: p.id,
        bookingId: p.bookingId as string,
        messageId: p.messageId,
        resolution: p.resolution,
        timerStartedAt: p.timerStartedAt,
        messageSyncedAt: p.messageSyncedAt,
      })),
      refusalEmail: email?.status ?? null,
      replacementStartAt: replacement?.startAt ?? null,
    });
  };

  // -------------------------------------------------------------------------
  // Avis (resolve_review)
  // -------------------------------------------------------------------------

  private insertPrompt(row: Partial<PromptRow> & { kind: PromptKind }): PromptRow {
    const prompt: PromptRow = {
      id: this.nextId(),
      inquiryId: null,
      bookingId: null,
      messageId: null,
      relaunchMessageId: null,
      dueAt: null,
      relaunchAt: null,
      timerStartedAt: null,
      resolution: null,
      resolvedAt: null,
      messageSyncedAt: null,
      createdAt: this.now(),
      ...row,
    };
    this.prompts.set(prompt.id, prompt);
    return prompt;
  }

  createReviewPrompt = async (input: {
    inquiryId: string;
    bookingId: string;
    dueAt: string;
    relaunchAt: string | null;
  }): Promise<{ id: string }> => {
    const existing = this.reviewOf(input.bookingId);
    if (existing) return { id: existing.id };
    const prompt = this.insertPrompt({ kind: "review", ...input });
    return { id: prompt.id };
  };

  markReviewTimerStarted = async (promptId: string): Promise<void> => {
    this.prompt(promptId).timerStartedAt ??= this.now();
  };

  resolveReview = async (
    promptId: string,
    resolution: PromptResolution,
    bookingId: string | null = null,
  ): Promise<ResolveResult> => {
    const prompt = this.prompts.get(promptId);
    if (!prompt || prompt.kind !== "review") {
      return { outcome: "not_found", resolution: null, inquiryId: null, bookingId: null };
    }
    const base = { inquiryId: prompt.inquiryId, bookingId: prompt.bookingId };
    if (prompt.resolution) return { outcome: "already_resolved", resolution: prompt.resolution, ...base };
    if (resolution === "default") {
      if (bookingId !== prompt.bookingId) return { outcome: "mismatch", resolution: null, ...base };
      if (Date.parse(prompt.dueAt!) > this.clock.getTime()) return { outcome: "not_due", resolution: null, ...base };
    }
    const inquiry = this.inquiry(prompt.inquiryId!);
    const booking = this.booking(prompt.bookingId!);
    if (resolution === "cancelled" || booking.closedReason !== null || inquiry.status !== "in_review") {
      Object.assign(prompt, { resolution: "cancelled", resolvedAt: this.now() });
      return { outcome: "cancelled", resolution: "cancelled", ...base };
    }
    if (resolution === "refused") {
      Object.assign(inquiry, {
        status: "not_qualified",
        decidedBy: "consultant",
        decidedAt: this.now(),
        reasonCode: inquiry.reasonCode ?? "other",
        alternative: inquiry.alternative ?? "free_resources",
      });
    } else {
      Object.assign(inquiry, {
        status: "qualified",
        decidedBy: resolution === "default" ? "default" : "consultant",
        decidedAt: this.now(),
        alternative: null,
      });
    }
    Object.assign(prompt, { resolution, resolvedAt: this.now() });
    return { outcome: "resolved", resolution, ...base };
  };

  getReviewPrompt = async (promptId: string): Promise<ReviewPrompt> => {
    const prompt = this.prompt(promptId);
    const inquiry = this.inquiry(prompt.inquiryId!);
    const prospect = this.prospects.get(inquiry.prospectId)!;
    const booking = this.booking(prompt.bookingId!);
    return structuredClone({
      id: prompt.id,
      inquiryId: inquiry.id,
      prospectId: inquiry.prospectId,
      bookingId: booking.id,
      messageId: prompt.messageId,
      relaunchMessageId: prompt.relaunchMessageId,
      dueAt: prompt.dueAt!,
      relaunchAt: prompt.relaunchAt,
      resolution: prompt.resolution,
      view: {
        promptId: prompt.id,
        prospect: {
          name: prospect.name,
          email: prospect.email,
          company: prospect.company,
          role: prospect.role,
          website: prospect.website,
        },
        startAt: booking.startAt,
        dueAt: prompt.dueAt!,
        reason: inquiry.reason,
        summary: inquiry.summary,
        answers: inquiry.answers,
        refusal: { reasonCode: inquiry.reasonCode, alternative: inquiry.alternative },
      },
    });
  };

  setPromptMessage = async (promptId: string, field: "message_id" | "relaunch_message_id", messageId: number) => {
    const prompt = this.prompt(promptId);
    if (field === "message_id") prompt.messageId = messageId;
    else prompt.relaunchMessageId = messageId;
  };

  markPromptSynced = async (promptId: string): Promise<void> => {
    this.prompt(promptId).messageSyncedAt ??= this.now();
  };

  createAlertPrompt = async (input: { inquiryId: string | null; bookingId: string | null }) => {
    return { id: this.insertPrompt({ kind: "alert", ...input }).id };
  };

  // -------------------------------------------------------------------------
  // Rappels
  // -------------------------------------------------------------------------

  getReminderBooking = async (bookingId: string): Promise<ReminderBooking> => {
    const booking = this.booking(bookingId);
    const inquiry = this.inquiry(booking.inquiryId);
    return structuredClone({
      id: booking.id,
      inquiryId: inquiry.id,
      prospectId: inquiry.prospectId,
      calUid: booking.calUid,
      startAt: booking.startAt,
      status: booking.status,
      closedReason: booking.closedReason,
      meetingUrl: booking.meetingUrl,
      createdAt: booking.createdAt,
    });
  };

  // -------------------------------------------------------------------------
  // Désinscription
  // -------------------------------------------------------------------------

  findUpcomingBookings = async (prospectId: string, now: Date): Promise<UpcomingBooking[]> => {
    const prospect = this.prospects.get(prospectId);
    if (!prospect) return [];
    return [...this.bookings.values()]
      .filter((b) => this.inquiry(b.inquiryId).prospectId === prospectId)
      .filter((b) => b.closedReason === null && (b.status === "pending" || b.status === "accepted"))
      .filter((b) => Date.parse(b.startAt) > now.getTime())
      .sort((a, b) => a.startAt.localeCompare(b.startAt))
      .map((b) => ({
        bookingId: b.id,
        inquiryId: b.inquiryId,
        startAt: b.startAt,
        prospect: { name: prospect.name, email: prospect.email, company: prospect.company },
      }));
  };

  createOptOutNotice = async (input: { inquiryId: string; bookingId: string }) => {
    const existing = [...this.prompts.values()].find((p) => p.kind === "opt_out_notice" && p.bookingId === input.bookingId);
    const prompt = existing ?? this.insertPrompt({ kind: "opt_out_notice", ...input });
    return { id: prompt.id, messageId: prompt.messageId };
  };

  unsubscribeProspect = async (prospectId: string): Promise<"unsubscribed" | "already_unsubscribed" | "not_found"> => {
    const prospect = this.prospects.get(prospectId);
    if (!prospect) return "not_found";
    if (prospect.unsubscribedAt) return "already_unsubscribed";
    prospect.unsubscribedAt = this.now();
    return "unsubscribed";
  };

  // -------------------------------------------------------------------------
  // Passerelle d'envoi (outbound_emails)
  // -------------------------------------------------------------------------

  emailStore(): EmailStore {
    return {
      insertPending: async (input) => {
        if ([...this.emails.values()].some((e) => e.key === input.idempotencyKey)) return null;
        const row: EmailRow = {
          id: this.nextId(),
          key: input.idempotencyKey,
          kind: input.kind,
          prospectId: input.prospectId,
          inquiryId: input.inquiryId,
          status: "pending",
          refusalReason: null,
          attempts: 0,
          createdAt: new Date(this.clock),
          error: null,
        };
        this.emails.set(row.id, row);
        return { ...row };
      },
      findByKey: async (key) => {
        const row = [...this.emails.values()].find((e) => e.key === key);
        return row ? { ...row } : null;
      },
      getRecipient: async (prospectId, inquiryId): Promise<Recipient> => {
        const prospect = this.prospects.get(prospectId)!;
        const inquiry = this.inquiry(inquiryId);
        return {
          email: prospect.email,
          name: prospect.name,
          unsubscribedAt: prospect.unsubscribedAt ? new Date(prospect.unsubscribedAt) : null,
          consentAt: inquiry.consentAt ? new Date(inquiry.consentAt) : null,
        };
      },
      markRefused: async (id, reason: EmailRefusalReason) => {
        Object.assign(this.emails.get(id)!, { status: "refused" as EmailStatus, refusalReason: reason });
      },
      markSent: async (id, info) => {
        Object.assign(this.emails.get(id)!, { status: "sent" as EmailStatus, attempts: info.attempts });
      },
      markFailed: async (id, info) => {
        Object.assign(this.emails.get(id)!, { status: "failed" as EmailStatus, attempts: info.attempts, error: info.error });
      },
      markRejected: async (id, info) => {
        Object.assign(this.emails.get(id)!, { status: "rejected" as EmailStatus, attempts: info.attempts, error: info.error });
      },
    };
  }
}
