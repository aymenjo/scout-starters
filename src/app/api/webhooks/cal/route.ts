import type { NextRequest } from "next/server";
import { bookingRef, isKnownTrigger, parseEnvelope, webhookExternalId } from "@/lib/cal/payload";
import { CAL_SIGNATURE_HEADER, verifyCalSignature } from "@/lib/cal/signature";
import type { Json } from "@/lib/db/database.types";
import { findWebhookEvent, insertWebhookEvent, markWebhookEvent, type WebhookEventRef } from "@/lib/db/repo";
import { getEnv } from "@/lib/env";
import { inngest } from "@/lib/inngest/client";
import { bookingCancelled, bookingRequested, bookingRescheduled } from "@/lib/inngest/events";
import { log } from "@/lib/log";

/**
 * Webhooks Cal.com.
 *
 * 1. Signature HMAC du corps brut vérifiée en temps constant (sinon 401).
 * 2. Event types hors CAL_EVENT_TYPE_IDS : acquittés sans trace.
 * 3. Enregistrement dans webhook_events, clé `<TRIGGER>:<uid>` unique :
 *    un webhook reçu deux fois n'est traité qu'une fois.
 * 4. BOOKING_REQUESTED, BOOKING_CANCELLED et BOOKING_RESCHEDULED →
 *    événement cal/booking.* (id = id du webhook_event, dédoublonné par
 *    Inngest), puis statut `dispatched`. FORM_SUBMITTED est enregistré
 *    `ignored` (phase 3).
 */

/** Déclencheurs transmis à Inngest, et l'événement de chacun. */
const DISPATCHED = {
  BOOKING_REQUESTED: bookingRequested,
  BOOKING_CANCELLED: bookingCancelled,
  BOOKING_RESCHEDULED: bookingRescheduled,
} as const;

function dispatchedEvent(trigger: string) {
  return trigger in DISPATCHED ? DISPATCHED[trigger as keyof typeof DISPATCHED] : null;
}

/** En-têtes conservés pour l'audit (jamais la signature). */
const KEPT_HEADERS = ["content-type", "user-agent", "x-cal-webhook-version"];

function reply(status: number, body: Record<string, string>): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function keptHeaders(request: NextRequest): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers[name] = value.slice(0, 500);
  }
  return headers;
}

export async function POST(request: NextRequest): Promise<Response> {
  const env = getEnv();
  const rawBody = await request.text();

  if (!verifyCalSignature(rawBody, request.headers.get(CAL_SIGNATURE_HEADER), env.CAL_WEBHOOK_SECRET)) {
    log.warn("cal_webhook.bad_signature");
    return reply(401, { error: "signature invalide" });
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return reply(400, { error: "JSON invalide" });
  }
  const envelope = parseEnvelope(json);
  if (!envelope) return reply(400, { error: "payload Cal.com invalide" });

  const trigger = envelope.triggerEvent;
  if (!isKnownTrigger(trigger)) {
    log.info("cal_webhook.unhandled_trigger", { trigger });
    return reply(200, { status: "ignored" });
  }

  const { uid, eventTypeId } = bookingRef(envelope.payload);
  const allowed = env.CAL_EVENT_TYPE_IDS;
  if (trigger !== "FORM_SUBMITTED" && allowed.length > 0 && !(eventTypeId && allowed.includes(eventTypeId))) {
    log.info("cal_webhook.other_event_type", { trigger, eventTypeId });
    return reply(200, { status: "ignored" });
  }
  const eventType = dispatchedEvent(trigger);
  if (eventType && !uid) return reply(400, { error: "uid manquant" });

  const externalId = webhookExternalId(trigger, envelope.payload, rawBody);
  const dispatchable = eventType !== null;

  try {
    let event: WebhookEventRef | null = await insertWebhookEvent({
      externalId,
      triggerEvent: trigger,
      rawBody,
      payload: json as Json,
      headers: keptHeaders(request),
      status: dispatchable ? "received" : "ignored",
    });

    if (!event) {
      const existing = await findWebhookEvent(externalId);
      // Seul un webhook reçu mais pas encore transmis (envoi précédent en
      // échec) est retransmis ; le reste est un doublon.
      if (!existing || existing.status !== "received" || !dispatchable) {
        log.info("cal_webhook.duplicate", { externalId, status: existing?.status ?? null });
        return reply(200, { status: "duplicate" });
      }
      event = existing;
    }

    if (!eventType) {
      log.info("cal_webhook.recorded", { externalId, webhookEventId: event.id });
      return reply(200, { status: "ignored" });
    }

    await inngest.send(eventType.create({ webhookEventId: event.id, calUid: uid as string }, { id: event.id }));
    await markWebhookEvent(event.id, { status: "dispatched" });
    log.info("cal_webhook.dispatched", { externalId, webhookEventId: event.id });
    return reply(200, { status: "dispatched" });
  } catch (error) {
    // 500 : Cal.com peut renvoyer le webhook, qui sera alors retransmis.
    log.error("cal_webhook.failed", { externalId, err: error });
    return reply(500, { error: "erreur interne" });
  }
}
