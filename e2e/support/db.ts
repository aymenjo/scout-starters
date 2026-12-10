import { createClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/db/database.types";
import { requireEnv } from "./stack";

/** Lecture de la base Supabase locale (clé service role), pour observer les faits. */

const db = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

export type Booking = Tables<"bookings">;
export type Inquiry = Tables<"inquiries">;
export type Prospect = Tables<"prospects">;
export type OutboundEmail = Tables<"outbound_emails">;
export type Prompt = Tables<"consultant_prompts">;

type Result<T> = { data: T | null; error: { message: string } | null };

function maybe<T>(result: Result<T>): T | null {
  if (result.error) throw new Error(`Supabase : ${result.error.message}`);
  return result.data;
}

function one<T>(result: Result<T>): T {
  const row = maybe(result);
  if (row === null) throw new Error("Supabase : ligne introuvable");
  return row;
}

function rows<T>(result: Result<T[]>): T[] {
  return maybe(result) ?? [];
}

export async function bookingByUid(calUid: string): Promise<Booking | null> {
  return maybe(await db.from("bookings").select("*").eq("cal_uid", calUid).maybeSingle());
}

export async function inquiry(id: string): Promise<Inquiry> {
  return one(await db.from("inquiries").select("*").eq("id", id).single());
}

export async function prospectByEmail(email: string): Promise<Prospect | null> {
  return maybe(await db.from("prospects").select("*").eq("email", email.toLowerCase()).maybeSingle());
}

export async function inquiriesOf(prospectId: string): Promise<Inquiry[]> {
  return rows(await db.from("inquiries").select("*").eq("prospect_id", prospectId).order("received_at"));
}

export async function emailsOf(prospectId: string): Promise<OutboundEmail[]> {
  return rows(await db.from("outbound_emails").select("*").eq("prospect_id", prospectId).order("created_at"));
}

export async function promptsOf(bookingId: string): Promise<Prompt[]> {
  return rows(await db.from("consultant_prompts").select("*").eq("booking_id", bookingId).order("created_at"));
}

export type WebhookEvent = Tables<"webhook_events">;

export async function webhookEvent(externalId: string): Promise<WebhookEvent | null> {
  return maybe(await db.from("webhook_events").select("*").eq("source", "cal").eq("external_id", externalId).maybeSingle());
}

/** Email enregistré sous une clé d'idempotence (fiche, récap : adressés au consultant). */
export async function emailByKey(key: string): Promise<OutboundEmail | null> {
  return maybe(await db.from("outbound_emails").select("*").eq("idempotency_key", key).maybeSingle());
}

export type Brief = Tables<"briefs">;

export async function briefOf(bookingId: string): Promise<Brief | null> {
  return maybe(await db.from("briefs").select("*").eq("booking_id", bookingId).maybeSingle());
}

