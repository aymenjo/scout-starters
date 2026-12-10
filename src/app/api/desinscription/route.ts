import type { NextRequest } from "next/server";
import { unsubscribeProspect } from "@/lib/db/repo";
import { getEnv } from "@/lib/env";
import { noticePage } from "@/lib/html";
import { inngest } from "@/lib/inngest/client";
import { prospectOptedOut } from "@/lib/inngest/events";
import { log } from "@/lib/log";
import { verifyToken } from "@/lib/tokens";

/**
 * « Ne plus être contacté ».
 * - GET : lien dans le corps des emails → page « C'est noté ».
 * - POST : bouton natif du client mail (List-Unsubscribe-Post, RFC 8058).
 * Désinscrit dès le premier clic, de façon idempotente.
 */

const HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
};

function page(status: number, title: string, message: string): Response {
  return new Response(noticePage(title, message), {
    status,
    headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" },
  });
}

function plain(status: number, body: string): Response {
  return new Response(body, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}

async function unsubscribe(request: NextRequest): Promise<{ ok: true } | { ok: false }> {
  const result = verifyToken(request.nextUrl.searchParams.get("t"), {
    purpose: "unsubscribe",
    secret: getEnv().TOKEN_SECRET,
  });
  if (!result.ok) {
    log.warn("unsubscribe.invalid_token", { reason: result.reason, method: request.method });
    return { ok: false };
  }

  const prospectId = result.subject;
  const outcome = await unsubscribeProspect(prospectId);
  log.info("unsubscribe.done", { prospectId, outcome, method: request.method });

  // La base fait foi (la passerelle refuse tout envoi). L'événement arrête les
  // rappels et prévient le consultant d'un rendez-vous maintenu : émis
  // seulement à la première désinscription, et attendu avant la réponse
  // (dans after(), il pouvait se perdre). Son id le dédoublonne côté Inngest.
  if (outcome === "unsubscribed") {
    try {
      await inngest.send(prospectOptedOut.create({ prospectId }, { id: `opted_out:${prospectId}` }));
    } catch (error) {
      log.error("unsubscribe.event_failed", { prospectId, err: error });
    }
  }
  return { ok: true };
}

export async function GET(request: NextRequest): Promise<Response> {
  const result = await unsubscribe(request);
  if (!result.ok) {
    return page(400, "Lien invalide", "Ce lien de désinscription n'est pas valide. Répondez simplement à l'email reçu pour ne plus être contacté.");
  }
  return page(200, "C'est noté", "Vous ne recevrez plus aucun email de notre part.");
}

export async function POST(request: NextRequest): Promise<Response> {
  const result = await unsubscribe(request);
  return result.ok ? plain(200, "C'est noté") : plain(400, "Lien invalide");
}
