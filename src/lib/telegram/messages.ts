import { answerLabels, type AnswerKey } from "@/config/booking-fields";
import { formatParisDateTime } from "@/lib/dates";
import type { AlternativeKind, Answers, PromptResolution, ReasonCode } from "@/lib/domain/types";
import type { InlineButton, TelegramMessage } from "./api";

/**
 * Messages Telegram envoyés au consultant : HTML échappé, au plus 4 096
 * caractères, boutons dont le callback_data référence une consultant_prompts
 * (`rv:a:<uuid>` accepter, `rv:r:<uuid>` refuser ; au plus 64 octets).
 */

export const TELEGRAM_TEXT_LIMIT = 4096;
const NEED_LIMIT = 400;

/** Échappement du mode HTML de Telegram. */
export function escapeTelegramHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const esc = escapeTelegramHtml;

function truncate(value: string, limit: number): string {
  const clean = value.trim();
  return clean.length <= limit ? clean : `${clean.slice(0, limit - 1).trimEnd()}…`;
}

/** Garde-fou : un texte trop long est coupé avant la limite de Telegram. */
function clamp(text: string): string {
  return text.length <= TELEGRAM_TEXT_LIMIT ? text : `${text.slice(0, TELEGRAM_TEXT_LIMIT - 1)}…`;
}

// ---------------------------------------------------------------------------
// Boutons
// ---------------------------------------------------------------------------

export type ReviewAnswer = "accepted" | "refused";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function reviewCallbackData(answer: ReviewAnswer, promptId: string): string {
  return `rv:${answer === "accepted" ? "a" : "r"}:${promptId}`;
}

export function parseCallbackData(data: string | null | undefined): { promptId: string; answer: ReviewAnswer } | null {
  const match = /^rv:([ar]):(.+)$/.exec(data ?? "");
  if (!match || !UUID.test(match[2] ?? "")) return null;
  return { promptId: (match[2] as string).toLowerCase(), answer: match[1] === "a" ? "accepted" : "refused" };
}

function reviewButtons(promptId: string): InlineButton[][] {
  return [
    [
      { text: "✅ Accepter", callbackData: reviewCallbackData("accepted", promptId) },
      { text: "❌ Refuser", callbackData: reviewCallbackData("refused", promptId) },
    ],
  ];
}

// ---------------------------------------------------------------------------
// Libellés
// ---------------------------------------------------------------------------

const REASON_LABELS: Record<ReasonCode, string> = {
  budget_below_minimum: "budget insuffisant",
  individual: "particulier",
  solo_freelancer: "indépendant seul",
  company_too_large: "plus de 50 personnes",
  start_too_far: "démarrage lointain",
  start_unknown: "démarrage inconnu",
  out_of_scope: "hors périmètre",
  unclear_need: "besoin flou",
  other: "autre",
};

const ALTERNATIVE_LABELS: Record<AlternativeKind, string> = {
  come_back_later: "« revenez quand le projet sera mûr »",
  free_resources: "ressources gratuites",
};

/** « Claire Moreau (Atelier Moreau) » */
function who(prospect: ReviewView["prospect"]): string {
  const name = prospect.name?.trim() || prospect.email;
  return prospect.company?.trim() ? `${name} (${prospect.company.trim()})` : name;
}

// ---------------------------------------------------------------------------
// Avis sur un doute
// ---------------------------------------------------------------------------

/** Ce qu'affiche un avis : la demande, le créneau, l'échéance et ce qu'impliquerait un refus. */
export interface ReviewView {
  promptId: string;
  prospect: {
    name: string | null;
    email: string;
    company: string | null;
    role: string | null;
    website: string | null;
  };
  /** ISO 8601 */
  startAt: string;
  /** ISO 8601 */
  dueAt: string;
  /** Raison du doute (analyse). */
  reason: string | null;
  summary: string | null;
  answers: Answers;
  /** Ce que reprendrait un refus. */
  refusal: { reasonCode: ReasonCode | null; alternative: AlternativeKind | null };
}

/** Raison enregistrée (« Doute : … ») sans son préfixe, déjà dit par le libellé. */
function doubtReason(reason: string | null): string {
  return reason?.trim().replace(/^Doute\s*:\s*/i, "") || "—";
}

function reviewBody(view: ReviewView): string[] {
  const { prospect } = view;
  const identity = [
    prospect.role?.trim() ? esc(prospect.role.trim()) : null,
    esc(prospect.email),
    prospect.website?.trim() ? esc(prospect.website.trim()) : null,
  ].filter(Boolean);

  const answers = (Object.keys(answerLabels) as AnswerKey[])
    .filter((key) => key !== "need")
    .map((key) => `${esc(answerLabels[key])} : ${esc(view.answers[key] ?? "—")}`);

  const refusalCode = view.refusal.reasonCode ?? "other";
  const refusalAlternative = view.refusal.alternative ?? "free_resources";

  return [
    `<b>${esc(who(prospect))}</b>`,
    identity.join(" · "),
    "",
    `Créneau : ${esc(formatParisDateTime(new Date(view.startAt)))}`,
    `Sans réponse : confirmé par défaut le ${esc(formatParisDateTime(new Date(view.dueAt)))}`,
    "",
    `<b>Raison du doute</b> : ${esc(truncate(doubtReason(view.reason), NEED_LIMIT))}`,
    ...(view.summary?.trim() ? [`<b>Synthèse</b> : ${esc(truncate(view.summary, NEED_LIMIT))}`] : []),
    "",
    ...answers,
    `${esc(answerLabels.need)} : ${esc(truncate(view.answers.need ?? "—", NEED_LIMIT))}`,
    "",
    `Si refus : ${esc(ALTERNATIVE_LABELS[refusalAlternative])} (motif : ${esc(REASON_LABELS[refusalCode])})`,
  ];
}

/** Première notification d'un doute, avec les boutons. */
export function reviewPromptMessage(view: ReviewView): TelegramMessage {
  return { text: clamp(["🤔 <b>Avis demandé</b>", "", ...reviewBody(view)].join("\n")), buttons: reviewButtons(view.promptId) };
}

/** Relance, en réponse au message d'origine, avec les boutons. */
export function reviewRelaunchMessage(view: ReviewView): TelegramMessage {
  return {
    text: clamp(
      [
        `⏰ <b>Rappel</b> : avis toujours attendu pour ${esc(who(view.prospect))}.`,
        `Sans réponse, rendez-vous confirmé par défaut le ${esc(formatParisDateTime(new Date(view.dueAt)))}.`,
      ].join("\n"),
    ),
    buttons: reviewButtons(view.promptId),
  };
}

/** Décision affichée une fois l'avis résolu. */
export function resolutionLine(resolution: PromptResolution): string {
  switch (resolution) {
    case "accepted":
      return "✅ <b>Accepté</b> : rendez-vous confirmé dans Cal.com.";
    case "refused":
      return "❌ <b>Refusé</b> : créneau libéré, message bienveillant envoyé.";
    case "default":
      return "⏱ <b>Sans réponse</b> : rendez-vous confirmé par défaut.";
    case "cancelled":
      return "🚫 <b>Clos</b> : réservation annulée, décalée ou remplacée.";
  }
}

/** Message d'origine mis à jour : la demande, puis la décision, sans boutons. */
export function reviewResolvedMessage(view: ReviewView, resolution: PromptResolution): TelegramMessage {
  return { text: clamp([resolutionLine(resolution), "", ...reviewBody(view)].join("\n")) };
}

/** Relance mise à jour : la décision seule, sans boutons. */
export function relaunchResolvedMessage(view: ReviewView, resolution: PromptResolution): TelegramMessage {
  return { text: clamp(`${resolutionLine(resolution)}\n${esc(who(view.prospect))}`) };
}

// ---------------------------------------------------------------------------
// Annonces et alertes
// ---------------------------------------------------------------------------

/** Désinscription d'un prospect qui a un rendez-vous prévu. */
export function optOutNoticeMessage(input: {
  name: string | null;
  email: string;
  company: string | null;
  startAt: string;
}): TelegramMessage {
  const name = who({ ...input, role: null, website: null });
  return {
    text: clamp(
      `🔕 ${esc(name)} ne veut plus être contacté. Rendez-vous du ${esc(formatParisDateTime(new Date(input.startAt)))} maintenu ; aucun rappel ne lui sera envoyé.`,
    ),
  };
}

/** Échec définitif d'un traitement : à reprendre à la main dans Cal.com. */
export function alertMessage(input: { title: string; details: string[] }): TelegramMessage {
  return {
    text: clamp([`⚠️ <b>${esc(input.title)}</b>`, ...input.details.map(esc), "", "À traiter dans Cal.com."].join("\n")),
  };
}
