import { serve } from "inngest/next";
import { inngest } from "@/lib/inngest/client";
import { functions } from "@/lib/inngest/functions";

// Les étapes (analyse Claude, appels Cal.com, envoi) peuvent être longues.
export const maxDuration = 300;

export const { GET, POST, PUT } = serve({ client: inngest, functions });
