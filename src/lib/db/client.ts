import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getEnv } from "@/lib/env";
import type { Database } from "./database.types";

export type Db = SupabaseClient<Database>;

let client: Db | undefined;

/**
 * Client Supabase côté serveur, avec la clé service role (contourne la RLS).
 * Ne jamais l'exposer au navigateur : Scout n'a d'ailleurs aucune interface.
 */
export function getDb(): Db {
  if (!client) {
    const env = getEnv();
    client = createClient<Database>(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return client;
}
