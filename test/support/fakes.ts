/**
 * Doublures pour les tests : Cal.com et Telegram en mémoire, passerelle
 * d'envoi réelle branchée sur la base en mémoire, étapes Inngest
 * enregistrées.
 */
import { vi } from "vitest";
import type { ConsultantConfig } from "@/config/consultant";
import { CalApiError, type CalApi, type CalBooking } from "@/lib/cal/api";
import type { BookingStatus } from "@/lib/domain/types";
import { createGateway } from "@/lib/email/gateway";
import type { EmailTransport, OutgoingEmail } from "@/lib/email/transports/types";
import type { OutgoingEvent, StepRunner } from "@/lib/inngest/steps";
import type { TelegramApi, TelegramMessage } from "@/lib/telegram/api";
import type { MemoryDb } from "./memory-db";

export const testConsultant: ConsultantConfig = {
  name: "Camille Martin",
  title: "Fondatrice",
  email: "camille@exemple.fr",
  notificationEmail: "camille.notifications@exemple.fr",
  website: "https://exemple.fr",
  bookingUrl: "https://cal.com/exemple/appel",
  directBookingUrl: "https://cal.com/exemple/direct",
  meetingTitle: "Appel découverte",
  freeResources: [{ title: "Guide", url: "https://exemple.fr/guide" }],
};

// ---------------------------------------------------------------------------
// Cal.com
// ---------------------------------------------------------------------------

/** Cal.com en mémoire : chaque réservation a un statut ; une action impossible répond 400, comme l'API. */
export class FakeCal implements CalApi {
  statuses = new Map<string, BookingStatus>();
  meetingUrls = new Map<string, string>();
  calls: Array<{ action: string; uid: string; reason?: string }> = [];
  /** Lien visio renvoyé à la confirmation. */
  confirmMeetingUrl: string | null = null;

  status(uid: string): BookingStatus {
    return this.statuses.get(uid) ?? "pending";
  }

  private transition(uid: string, action: string, allowed: BookingStatus[], target: BookingStatus, reason?: string) {
    this.calls.push({ action, uid, ...(reason !== undefined ? { reason } : {}) });
    if (!allowed.includes(this.status(uid))) throw new CalApiError(`Cal.com 400 sur POST ${action} : déjà ${this.status(uid)}`, 400);
    this.statuses.set(uid, target);
  }

  confirmBooking = vi.fn(async (uid: string) => {
    this.transition(uid, "confirm", ["pending"], "accepted");
    if (this.confirmMeetingUrl) this.meetingUrls.set(uid, this.confirmMeetingUrl);
    return { meetingUrl: this.confirmMeetingUrl };
  });

  declineBooking = vi.fn(async (uid: string, reason: string) => {
    this.transition(uid, "decline", ["pending"], "rejected", reason);
  });

  cancelBooking = vi.fn(async (uid: string, reason: string) => {
    this.transition(uid, "cancel", ["pending", "accepted"], "cancelled", reason);
  });

  getBooking = vi.fn(async (uid: string): Promise<CalBooking> => {
    this.calls.push({ action: "get", uid });
    return { uid, status: this.status(uid), startAt: null, meetingUrl: this.meetingUrls.get(uid) ?? null };
  });

  actions(): string[] {
    return this.calls.filter((call) => call.action !== "get").map((call) => `${call.action}:${call.uid}`);
  }
}

// ---------------------------------------------------------------------------
// Telegram
// ---------------------------------------------------------------------------

export class FakeTelegram implements TelegramApi {
  private nextId = 100;
  sent: Array<TelegramMessage & { messageId: number; replyTo?: number }> = [];
  edits: Array<{ messageId: number } & TelegramMessage> = [];
  answers: Array<{ callbackQueryId: string; text: string }> = [];
  webhooks: Array<{ url: string; secretToken: string; allowedUpdates: string[] }> = [];

  sendMessage = vi.fn(async (message: TelegramMessage & { replyTo?: number }) => {
    const messageId = ++this.nextId;
    this.sent.push({ ...message, messageId });
    return { messageId };
  });

  editMessageText = vi.fn(async (messageId: number, message: TelegramMessage) => {
    this.edits.push({ messageId, ...message });
  });

  answerCallbackQuery = vi.fn(async (callbackQueryId: string, text: string) => {
    this.answers.push({ callbackQueryId, text });
  });

  setWebhook = vi.fn(async (input: { url: string; secretToken: string; allowedUpdates: string[] }) => {
    this.webhooks.push(input);
  });
}

// ---------------------------------------------------------------------------
// Passerelle d'envoi
// ---------------------------------------------------------------------------

export interface CapturedEmail extends OutgoingEmail {
  kind?: string;
}

/** Passerelle réelle (consentement, désinscription, idempotence) sur la base en mémoire. */
export function memoryGateway(db: MemoryDb, consultant: ConsultantConfig = testConsultant) {
  const sent: CapturedEmail[] = [];
  const transport: EmailTransport & { fail: Error | null } = {
    name: "smtp",
    fail: null,
    async send(email) {
      if (transport.fail) throw transport.fail;
      sent.push(email);
      return { messageId: `msg-${sent.length}` };
    },
  };
  const gateway = createGateway({
    store: db.emailStore(),
    transport,
    from: "Scout <scout@localhost>",
    appUrl: "https://scout.exemple.fr",
    tokenSecret: "t".repeat(48),
    production: false,
    consultant,
  });
  return { gateway, sent, transport };
}

/** Texte rendu d'un email, pour vérifier son contenu. */
export function emailText(email: CapturedEmail | undefined): string {
  if (!email) throw new Error("email absent");
  return `${email.subject}\n${email.text}`;
}

// ---------------------------------------------------------------------------
// Étapes
// ---------------------------------------------------------------------------

export interface RecordedStep {
  step: StepRunner;
  /** Identifiants d'étape, dans l'ordre. */
  ids: string[];
  events: OutgoingEvent[];
  sleeps: Array<{ id: string; at: Date }>;
}

/**
 * Étapes exécutées en direct. Les valeurs renvoyées passent par JSON, comme
 * avec Inngest. `onSleep` simule le passage du temps (avance l'horloge).
 */
export function recordingStep(options: { onSleep?: (at: Date) => void } = {}): RecordedStep {
  const ids: string[] = [];
  const events: OutgoingEvent[] = [];
  const sleeps: Array<{ id: string; at: Date }> = [];
  const step: StepRunner = {
    async run<T>(id: string, fn: () => Promise<T>): Promise<T> {
      ids.push(id);
      const result = await fn();
      return (result === undefined ? null : JSON.parse(JSON.stringify(result))) as T;
    },
    async sleepUntil(id, at) {
      ids.push(id);
      sleeps.push({ id, at: new Date(at) });
      options.onSleep?.(new Date(at));
    },
    async sendEvent(id, payload) {
      ids.push(id);
      events.push(...(Array.isArray(payload) ? payload : [payload]));
    },
  };
  return { step, ids, events, sleeps };
}

/** Noms des événements émis, avec leurs données. */
export function eventsNamed(events: OutgoingEvent[], name: string): OutgoingEvent[] {
  return events.filter((event) => event.name === name);
}
