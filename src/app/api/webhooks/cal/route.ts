import type { NextRequest } from "next/server";
import { formIdOf } from "@/lib/cal/form";
import { bookingRef, isKnownTrigger, parseEnvelope, webhookExternalId } from "@/lib/cal/payload";
import { CAL_SIGNATURE_HEADER, verifyCalSignature } from "@/lib/cal/signature";
import type { Json } from "@/lib/db/database.types";
import { findWebhookEvent, insertWebhookEvent, markWebhookEvent, type WebhookEventRef } from "@/lib/db/repo";
import { allowedEventTypeIds, getEnv } from "@/lib/env";
import { inngest } from "@/lib/inngest/client";
import { bookingCancelled, bookingRequested, bookingRescheduled, formSubmitted } from "@/lib/inngest/events";
import { log } from "@/lib/log";

/**
 * Webhooks Cal.com.
 *
 * 1. Signature HMAC du corps brut vérifiée en temps constant (sinon 401).
 * 2. Filtres, acquittés sans trace : event types hors CAL_EVENT_TYPE_IDS
 *    (l'event « Rendez-vous direct » est toujours accepté), et formulaires
 *    autres que CAL_ROUTING_FORM_ID s'il est défini.
 * 3. Enregistrement dans webhook_events, clé `<TRIGGER>:<uid>` unique
 *    (formulaire : identifiant de la réponse, sinon empreinte du corps) :
 *    un webhook reçu deux fois n'est traité qu'une fois.
 * 4. BOOKING_REQUESTED, BOOKING_CANCELLED et BOOKING_RESCHEDULED →
 *    événement cal/booking.* ; FORM_SUBMITTED → cal/form.submitted (id = id
 *    du webhook_event, dédoublonné par Inngest), puis statut `dispatched`.
 */

/** Déclencheurs d'une réservation, et l'événement de chacun (uid exigé). */
const BOOKING_EVENTS = {
  BOOKING_REQUESTED: bookingRequested,
  BOOKING_CANCELLED: bookingCancelled,
  BOOKING_RESCHEDULED: bookingRescheduled,
} as const;

type BookingTrigger = keyof typeof BOOKING_EVENTS;

function isBookingTrigger(trigger: string): trigger is BookingTrigger {
  return trigger in BOOKING_EVENTS;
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
  if (trigger === "FORM_SUBMITTED") {
    const formId = formIdOf(envelope.payload);
    if (env.CAL_ROUTING_FORM_ID && formId !== env.CAL_ROUTING_FORM_ID) {
      log.info("cal_webhook.other_form", { formId });
      return reply(200, { status: "ignored" });
    }
  } else {
    const allowed = allowedEventTypeIds(env);
    if (allowed.length > 0 && !(eventTypeId && allowed.includes(eventTypeId))) {
      log.info("cal_webhook.other_event_type", { trigger, eventTypeId });
      return reply(200, { status: "ignored" });
    }
    if (!uid) return reply(400, { error: "uid manquant" });
  }

  const externalId = webhookExternalId(trigger, envelope.payload, rawBody);

  try {
    let event: WebhookEventRef | null = await insertWebhookEvent({
      externalId,
      triggerEvent: trigger,
      rawBody,
      payload: json as Json,
      headers: keptHeaders(request),
      status: "received",
    });

    if (!event) {
      const existing = await findWebhookEvent(externalId);
      // Seul un webhook reçu mais pas encore transmis (envoi précédent en
      // échec) est retransmis ; le reste est un doublon.
      if (!existing || existing.status !== "received") {
        log.info("cal_webhook.duplicate", { externalId, status: existing?.status ?? null });
        return reply(200, { status: "duplicate" });
      }
      event = existing;
    }

    await inngest.send(
      isBookingTrigger(trigger)
        ? BOOKING_EVENTS[trigger].create({ webhookEventId: event.id, calUid: uid as string }, { id: event.id })
        : formSubmitted.create({ webhookEventId: event.id }, { id: event.id }),
    );
    await markWebhookEvent(event.id, { status: "dispatched" });
    log.info("cal_webhook.dispatched", { externalId, webhookEventId: event.id });
    return reply(200, { status: "dispatched" });
  } catch (error) {
    // 500 : Cal.com peut renvoyer le webhook, qui sera alors retransmis.
    log.error("cal_webhook.failed", { externalId, err: error });
    return reply(500, { error: "erreur interne" });
  }
}
