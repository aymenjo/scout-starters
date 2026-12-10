import { eventType } from "inngest";
import { z } from "zod";

/**
 * Événements Inngest de Scout. L'`id` passé à l'envoi sert de clé de
 * dédoublonnage côté Inngest : un rejeu doit donc utiliser un nouvel id.
 */

/** Désinscription (« ne plus être contacté »). Consommé en phase 2. */
export const prospectOptedOut = eventType("scout/prospect.opted_out", {
  schema: z.object({ prospectId: z.string() }),
});

/**
 * Réservation en attente reçue de Cal.com. Ne porte que des identifiants :
 * le payload (données personnelles) reste en base, dans webhook_events.
 * Envoyé avec `id` = id du webhook_event.
 */
export const bookingRequested = eventType("cal/booking.requested", {
  schema: z.object({ webhookEventId: z.string(), calUid: z.string() }),
});
