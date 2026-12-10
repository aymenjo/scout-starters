import { answerLabels, type AnswerKey } from "@/config/booking-fields";
import { ATTENDANCE_LABELS, AUTHOR_LABELS, REASON_LABELS, SOURCE_LABELS, STATUS_LABELS } from "@/config/labels";
import { formatParisDate, formatParisDateTime, formatParisTime } from "@/lib/dates";
import type { BriefHistoryEntry, BriefRecord, BriefSubject } from "@/lib/db/repo";
import { button, heading, kv, link, list, p, type Block, type EmailMessage, type Inline } from "@/lib/email/layout";
import type { ConsultantRenderContext } from "@/lib/email/types";
import { safeUrl } from "@/lib/html";

export interface ConsultantBriefInput {
  subject: BriefSubject;
  /** Parties générées ; null si la préparation n'a rien donné. */
  brief: BriefRecord | null;
  meetingUrl: string | null;
}

/** « Claire Moreau (Atelier Moreau) » */
function who(prospect: BriefSubject["prospect"]): string {
  const name = prospect.name?.trim() || prospect.email;
  return prospect.company?.trim() ? `${name} (${prospect.company.trim()})` : name;
}

/** « 12 novembre : formulaire, écartée par le formulaire (budget insuffisant, règle) ; rendez-vous du …, Absent » */
function historyLine(entry: BriefHistoryEntry): Inline[] {
  const parts = [`${formatParisDate(new Date(entry.receivedAt))} : ${SOURCE_LABELS[entry.source]}, ${STATUS_LABELS[entry.status]}`];
  const why = [entry.reasonCode ? REASON_LABELS[entry.reasonCode] : null, entry.decidedBy ? AUTHOR_LABELS[entry.decidedBy] : null]
    .filter(Boolean)
    .join(", ");
  if (why) parts[0] += ` (${why})`;
  if (entry.startAt) {
    const attendance = entry.attendance ? ATTENDANCE_LABELS[entry.attendance] : "présence non renseignée";
    parts.push(`rendez-vous du ${formatParisDateTime(new Date(entry.startAt))}, ${attendance}`);
  }
  return [parts.join(" ; ")];
}

/**
 * Fiche envoyée au consultant 1 h avant l'appel. Les parties qui manquent
 * (génération ou lecture du site en échec) sont simplement absentes.
 */
export function consultantBriefEmail(input: ConsultantBriefInput, _ctx: ConsultantRenderContext): EmailMessage {
  const { subject, brief } = input;
  const startAt = new Date(subject.startAt);
  const prospect = subject.prospect;
  const meetingUrl = safeUrl(input.meetingUrl);
  const website = safeUrl(prospect.website);

  const blocks: Block[] = [
    p(`Appel découverte le ${formatParisDateTime(startAt)} (heure de Paris).`),
    ...(meetingUrl ? [button("Rejoindre l'appel", meetingUrl)] : []),
  ];

  if (brief?.summaryLine) blocks.push(heading("En une ligne"), p(brief.summaryLine));
  if (brief && brief.questions.length > 0) {
    blocks.push(heading("Questions à poser"), list(...brief.questions.map((question) => [question])));
  }

  blocks.push(
    heading("Contact"),
    kv(
      ["Nom", prospect.name?.trim() || "—"],
      ["Email", { text: prospect.email, href: `mailto:${prospect.email}` }],
      ["Entreprise", prospect.company?.trim() || "—"],
      ["Rôle", prospect.role?.trim() || "—"],
      ["Site", website ? link(prospect.website!.trim(), website) : prospect.website?.trim() || "—"],
    ),
  );

  const answers = (Object.keys(answerLabels) as AnswerKey[]).map(
    (key): [string, Inline] => [answerLabels[key], subject.answers[key]?.trim() || "—"],
  );
  blocks.push(heading("Ses réponses"));
  if (subject.answersFrom) {
    blocks.push(p(`Réponses du formulaire du ${formatParisDate(new Date(subject.answersFrom))} (rendez-vous direct, sans questionnaire).`));
  }
  blocks.push(kv(...answers));

  blocks.push(
    heading("Verdict"),
    kv(
      ["Origine", SOURCE_LABELS[subject.source]],
      ["Décidé par", subject.decidedBy ? AUTHOR_LABELS[subject.decidedBy] : "—"],
      ["Raison", subject.reason?.trim() || "—"],
      ...(subject.summary?.trim() ? [["Synthèse de l'analyse", subject.summary.trim()] as [string, Inline]] : []),
    ),
  );

  if (brief?.companyNotes) {
    const source = safeUrl(brief.companyUrl);
    blocks.push(heading("L'entreprise"), p(brief.companyNotes), ...(source ? [p("Lu sur ", link(source, source), ".")] : []));
  }

  if (subject.history.length > 0) {
    blocks.push(heading("Historique"), list(...subject.history.map(historyLine)));
  }

  return {
    subject: `Fiche : ${who(prospect)}, ${formatParisDate(startAt)} à ${formatParisTime(startAt)}`,
    preheader: brief?.summaryLine ?? `Appel découverte à ${formatParisTime(startAt)}.`,
    greeting: "",
    blocks,
  };
}
