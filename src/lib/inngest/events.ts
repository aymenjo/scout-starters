import { eventType } from "inngest";
import { z } from "zod";
import type { OutgoingEvent } from "./steps";

/**
 * Événements Inngest de Scout. Ils ne portent que des identifiants : les
 * données personnelles restent en base. L'`id` passé à l'envoi sert de clé
 * de dédoublonnage côté Inngest (24 h) : un rejeu doit donc utiliser un
 * nouvel id.
 */

// ---------------------------------------------------------------------------
// Webhooks Cal.com (id = id du webhook_event)
// ---------------------------------------------------------------------------

/** Réservation en attente, ou décalage à confirmer (rescheduleUid dans le payload). */
export const bookingRequested = eventType("cal/booking.requested", {
  schema: z.object({ webhookEventId: z.string(), calUid: z.string() }),
});

/** Réservation annulée dans Cal.com (prospect, consultant, ou écho d'une annulation de Scout). */
export const bookingCancelled = eventType("cal/booking.cancelled", {
  schema: z.object({ webhookEventId: z.string(), calUid: z.string() }),
});

/** Réservation décalée et confirmée d'office par Cal.com. */
export const bookingRescheduled = eventType("cal/booking.rescheduled", {
  schema: z.object({ webhookEventId: z.string(), calUid: z.string() }),
});

/** Soumission du formulaire de routage : écarte les cas évidents. */
export const formSubmitted = eventType("cal/form.submitted", {
  schema: z.object({ webhookEventId: z.string() }),
});

// ---------------------------------------------------------------------------
// Scout
// ---------------------------------------------------------------------------

/**
 * Un fait a changé sur une demande (ingestion, décision, fermeture, avis) :
 * le réconciliateur relit l'état et agit. Sans id : il est idempotent.
 */
export const inquiryChanged = eventType("scout/inquiry.changed", {
  schema: z.object({ inquiryId: z.string() }),
});

/** Démarre le minuteur d'un doute. Envoyé avec id = `review:<bookingId>`. */
export const reviewRequested = eventType("scout/review.requested", {
  schema: z.object({ inquiryId: z.string(), bookingId: z.string(), promptId: z.string() }),
});

/** Le consultant a répondu à un avis : arrête son minuteur. */
export const reviewAnswered = eventType("scout/review.answered", {
  schema: z.object({ promptId: z.string(), inquiryId: z.string() }),
});

/** Rendez-vous confirmé : planifie les rappels. Envoyé avec id = `reminders:<bookingId>`. */
export const bookingConfirmed = eventType("scout/booking.confirmed", {
  schema: z.object({ bookingId: z.string(), inquiryId: z.string(), prospectId: z.string() }),
});

/**
 * Rendez-vous confirmé : prépare la fiche et posera la question de présence.
 * Envoyé avec id = `followup:<bookingId>`, que le prospect soit joignable ou non.
 */
export const bookingFollowup = eventType("scout/booking.followup", {
  schema: z.object({ bookingId: z.string(), inquiryId: z.string() }),
});

/** Réservation fermée (annulée, décalée, remplacée, refusée) : arrête minuteur, rappels, fiche et présence. */
export const bookingClosed = eventType("scout/booking.closed", {
  schema: z.object({ bookingId: z.string(), inquiryId: z.string() }),
});

/** Désinscription (« ne plus être contacté »). Envoyé avec id = `opted_out:<prospectId>`. */
export const prospectOptedOut = eventType("scout/prospect.opted_out", {
  schema: z.object({ prospectId: z.string() }),
});

/** Inscription du webhook Telegram, déclenchée à la main depuis le tableau de bord Inngest. */
export const telegramSetup = eventType("scout/telegram.setup", {
  schema: z.object({}),
});

/**
 * Événement typé (créé par `<type>.create(data, { id })`) ramené à un objet
 * simple, pour `step.sendEvent`.
 */
export function toOutgoing(created: { name: string; data: Record<string, unknown>; id?: string }): OutgoingEvent {
  return { name: created.name, data: created.data, ...(created.id ? { id: created.id } : {}) };
}

/**
 * Récap demandé à la main (`npm run recap`, tableau de bord Inngest), sur
 * [from, to) ou les 7 derniers jours. Envoyé avec id = `recap:<requestId>`.
 */
export const recapRequested = eventType("scout/recap.requested", {
  schema: z.object({
    requestId: z.string().min(1),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
  }),
});

