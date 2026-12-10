import { Inngest } from "inngest";

/**
 * Client Inngest de Scout. En local, `INNGEST_DEV=1` est obligatoire : le SDK
 * v4 vise le cloud par défaut. En prod, INNGEST_EVENT_KEY et
 * INNGEST_SIGNING_KEY sont fournies par l'intégration Vercel.
 */
export const inngest = new Inngest({ id: "scout" });
