import { answerLabels, type AnswerKey } from "@/config/booking-fields";
import { ALTERNATIVE_LABELS, ATTENDANCE_LABELS, REASON_LABELS } from "@/config/labels";
import { formatParisDateTime, formatParisTime } from "@/lib/dates";
import type { AlternativeKind, Answers, Attendance, EmailStatus, PromptResolution, ReasonCode } from "@/lib/domain/types";
import type { InlineButton, TelegramMessage } from "./api";

/**
 * Messages Telegram envoyés au consultant : HTML échappé, au plus 4 096
 * caractères, boutons dont le callback_data référence une consultant_prompts
 * (avis : `rv:a:<uuid>` accepter, `rv:r:<uuid>` refuser ; présence :
 * `at:a|p|n:<uuid>` absent, présent pertinent, présent pas pertinent ; au
 * plus 64 octets).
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

const ATTENDANCE_CODES: Record<Attendance, string> = { absent: "a", relevant: "p", not_relevant: "n" };

export function attendanceCallbackData(attendance: Attendance, promptId: string): string {
  return `at:${ATTENDANCE_CODES[attendance]}:${promptId}`;
}

export type CallbackAction =
  | { type: "review"; promptId: string; answer: ReviewAnswer }
  | { type: "attendance"; promptId: string; attendance: Attendance };

export function parseCallbackData(data: string | null | undefined): CallbackAction | null {
  const match = /^(rv|at):([a-z]):(.+)$/.exec(data ?? "");
  if (!match || !UUID.test(match[3] ?? "")) return null;
  const [, prefix, code, id] = match as unknown as [string, string, string, string];
  const promptId = id.toLowerCase();
  if (prefix === "rv") {
    if (code !== "a" && code !== "r") return null;
    return { type: "review", promptId, answer: code === "a" ? "accepted" : "refused" };
  }
  const attendance = (Object.keys(ATTENDANCE_CODES) as Attendance[]).find((key) => ATTENDANCE_CODES[key] === code);
  return attendance ? { type: "attendance", promptId, attendance } : null;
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

/**
 * Annonce de la fiche, 1 h avant l'appel : l'essentiel en un coup d'œil, la
 * fiche complète part par email.
 */
export function briefNoticeMessage(input: {
  name: string | null;
  email: string;
  company: string | null;
  startAt: string;
  summaryLine: string | null;
  questions: string[];
  meetingUrl: string | null;
}): TelegramMessage {
  const name = who({ ...input, role: null, website: null });
  const lines = [
    `📋 <b>${esc(name)}</b> à ${esc(formatParisTime(new Date(input.startAt)))}`,
    ...(input.summaryLine ? [esc(truncate(input.summaryLine, NEED_LIMIT))] : []),
    ...(input.questions.length > 0 ? ["", "<b>À demander</b>", ...input.questions.map((q, i) => `${i + 1}. ${esc(truncate(q, NEED_LIMIT))}`)] : []),
    "",
    ...(input.meetingUrl ? [`Visio : ${esc(input.meetingUrl)}`] : []),
    "Fiche complète dans ta boîte mail.",
  ];
  return { text: clamp(lines.join("\n")) };
}

// ---------------------------------------------------------------------------
// Présence après l'appel
// ---------------------------------------------------------------------------

export interface AttendanceMessageView {
  promptId: string;
  prospect: { name: string | null; email: string; company: string | null };
  startAt: string;
}

const ATTENDANCE_BUTTONS: Array<[Attendance, string]> = [
  ["absent", "🚫 Absent"],
  ["relevant", "✅ Présent – pertinent"],
  ["not_relevant", "➖ Présent – pas pertinent"],
];

function attendanceHeading(view: Omit<AttendanceMessageView, "promptId">): string {
  return `<b>${esc(who({ ...view.prospect, role: null, website: null }))}</b>, rendez-vous du ${esc(formatParisDateTime(new Date(view.startAt)))}`;
}

/** Question posée à la fin du rendez-vous : trois boutons, un par ligne. */
export function attendancePromptMessage(view: AttendanceMessageView): TelegramMessage {
  return {
    text: clamp(`👥 ${attendanceHeading(view)}
Comment ça s'est passé ?`),
    buttons: ATTENDANCE_BUTTONS.map(([attendance, text]) => [
      { text, callbackData: attendanceCallbackData(attendance, view.promptId) },
    ]),
  };
}

/** Sort de l'email « Absent », affiché au consultant. */
function noShowLine(status: EmailStatus | null): string {
  switch (status) {
    case "sent":
      return "Email envoyé pour choisir un nouveau créneau.";
    case "refused":
      return "Pas d'email : le prospect ne veut plus être contacté.";
    case "rejected":
      return "Email rejeté par le fournisseur d'envoi.";
    default:
      return "Pas d'email : rendez-vous annulé, décalé ou remplacé entre-temps.";
  }
}

/** Question mise à jour après le clic : le choix (et pour « Absent », le sort de l'email), sans boutons. */
export function attendanceResolvedMessage(
  view: Omit<AttendanceMessageView, "promptId">,
  attendance: Attendance,
  noShowEmail: EmailStatus | null,
): TelegramMessage {
  const lines = [`👥 ${attendanceHeading(view)}`, `<b>${esc(ATTENDANCE_LABELS[attendance])}</b>`];
  if (attendance === "absent") lines.push(esc(noShowLine(noShowEmail)));
  return { text: clamp(lines.join("\n")) };
}

/** Échec définitif d'un traitement : à reprendre à la main dans Cal.com. */
export function alertMessage(input: { title: string; details: string[] }): TelegramMessage {
  return {
    text: clamp([`⚠️ <b>${esc(input.title)}</b>`, ...input.details.map(esc), "", "À traiter dans Cal.com."].join("\n")),
  };
}
