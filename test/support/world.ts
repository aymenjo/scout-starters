/**
 * Scout de bout en bout, en mémoire : tri, changements Cal.com et
 * réconciliation enchaînés comme le ferait Inngest (chaque
 * scout/inquiry.changed déclenche une réconciliation). Les autres
 * événements émis sont gardés pour vérification.
 */
import { vi } from "vitest";
import { createFakeAnalyzer } from "@/lib/analyzer/fake";
import { applyBookingChange } from "@/lib/booking/changes";
import { DEFAULT_REVIEW_TIMINGS } from "@/lib/domain/schedule";
import type { Attendance } from "@/lib/domain/types";
import type { OutgoingEvent } from "@/lib/inngest/steps";
import { reconcileInquiry } from "@/lib/reconcile/reconcile";
import { screenForm } from "@/lib/screening/form";
import { triageBooking } from "@/lib/triage/triage";
import { DIRECT_EVENT_TYPE_ID, loadCalFixture, type calFixtures, type FormFixture } from "../fixtures/cal";
import { eventsNamed, FakeCal, FakeTelegram, memoryGateway, recordingStep } from "./fakes";
import { MemoryDb } from "./memory-db";

type Patch = (payload: Record<string, unknown>) => void;

export function createWorld() {
  const db = new MemoryDb();
  const cal = new FakeCal();
  const telegram = new FakeTelegram();
  const mail = memoryGateway(db);
  const analyzer = createFakeAnalyzer();
  const analyze = vi.spyOn(analyzer, "analyze");
  /** Tous les événements émis, dans l'ordre. */
  const events: OutgoingEvent[] = [];

  async function drain(emitted: OutgoingEvent[]): Promise<void> {
    events.push(...emitted);
    for (const event of eventsNamed(emitted, "scout/inquiry.changed")) {
      await reconcile(String(event.data.inquiryId));
    }
  }

  async function reconcile(inquiryId: string) {
    const recorded = recordingStep();
    const outcome = await reconcileInquiry(
      { inquiryId },
      { repo: db, cal, gateway: mail.gateway, telegram, timings: DEFAULT_REVIEW_TIMINGS },
      recorded.step,
    );
    await drain(recorded.events);
    return outcome;
  }

  function webhook(fixture: keyof typeof calFixtures, patch: Patch = () => {}): { id: string; uid: string } {
    const json = loadCalFixture(fixture);
    const payload = json.payload as Record<string, unknown>;
    patch(payload);
    return { id: db.addWebhookEvent(json, String(json.triggerEvent)), uid: String(payload.uid) };
  }

  /** Réservation reçue (BOOKING_REQUESTED) : tri, puis réconciliation. */
  async function book(fixture: keyof typeof calFixtures, patch: Patch = () => {}) {
    const { id, uid } = webhook(fixture, patch);
    const recorded = recordingStep();
    const outcome = await triageBooking(
      { webhookEventId: id },
      { repo: db, analyzer, directEventTypeId: DIRECT_EVENT_TYPE_ID },
      recorded.step,
    );
    await drain(recorded.events);
    return { ...outcome, uid, bookingId: db.bookingByUid(uid).id, webhookEventId: id };
  }

  /** Soumission du formulaire de routage (FORM_SUBMITTED) : écarté éventuel, puis réconciliation. */
  async function submitForm(fixture: FormFixture, patch: (payload: Record<string, unknown>) => void = () => {}) {
    const json = loadCalFixture(fixture);
    patch(json.payload as Record<string, unknown>);
    const id = db.addWebhookEvent(json, "FORM_SUBMITTED");
    const recorded = recordingStep();
    const outcome = await screenForm({ webhookEventId: id }, { repo: db }, recorded.step);
    await drain(recorded.events);
    return { outcome, webhookEventId: id, steps: recorded.ids };
  }

  /** Annulation ou décalage (BOOKING_CANCELLED, BOOKING_RESCHEDULED), puis réconciliation. */
  async function change(fixture: keyof typeof calFixtures, patch: Patch = () => {}) {
    const { id } = webhook(fixture, patch);
    return applyChange(id);
  }

  async function applyChange(webhookEventId: string) {
    const recorded = recordingStep();
    const outcome = await applyBookingChange(
      { webhookEventId },
      { repo: db, directEventTypeId: DIRECT_EVENT_TYPE_ID },
      recorded.step,
    );
    await drain(recorded.events);
    return outcome;
  }

  /** Clic sur un bouton de présence (comme le webhook Telegram), puis réconciliation. */
  async function clickAttendance(promptId: string, attendance: Attendance) {
    const result = await db.recordAttendance(promptId, attendance);
    if (result.inquiryId && result.outcome === "recorded") await reconcile(result.inquiryId);
    return result;
  }

  return {
    db,
    cal,
    telegram,
    mail,
    analyzer,
    analyze,
    events,
    book,
    submitForm,
    change,
    applyChange,
    webhook,
    reconcile,
    drain,
    clickAttendance,
  };
}

export type World = ReturnType<typeof createWorld>;

/** Donne un autre uid et un autre créneau à une fixture. */
export function slot(uid: string, startTime: string): Patch {
  return (payload) => {
    payload.uid = uid;
    payload.startTime = startTime;
    payload.endTime = new Date(Date.parse(startTime) + 30 * 60_000).toISOString();
  };
}
