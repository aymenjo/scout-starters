import { AUTHOR_LABELS, REASON_LABELS, SOURCE_LABELS } from "@/config/labels";
import { formatParisDate } from "@/lib/dates";
import { heading, kv, link, list, p, type Block, type EmailMessage, type Inline } from "@/lib/email/layout";
import type { ConsultantRenderContext } from "@/lib/email/types";
import type { Recap, RecapEntry } from "@/lib/recap/stats";

/** Récap envoyé au consultant : les chiffres, puis les écartés à repêcher éventuellement. */

const DAY_MS = 86_400_000;

/** « du lundi 30 novembre au dimanche 6 décembre » (fin exclue). */
function period(recap: Recap): string {
  const from = new Date(recap.from);
  const lastDay = new Date(Date.parse(recap.to) - 1);
  return Date.parse(recap.to) - Date.parse(recap.from) <= DAY_MS
    ? `du ${formatParisDate(from)}`
    : `du ${formatParisDate(from)} au ${formatParisDate(lastDay)}`;
}

function minutes(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min`;
  const hours = ms / 3_600_000;
  return `${hours.toFixed(1).replace(".", ",").replace(",0", "")} h`;
}

function percent(share: number): string {
  return `${Math.round(share * 100)} %`;
}

function authors(byAuthor: Recap["screenedOut"]["byAuthor"]): string {
  const parts = (Object.keys(byAuthor) as Array<keyof typeof byAuthor>)
    .filter((author) => (byAuthor[author] ?? 0) > 0)
    .map((author) => `${byAuthor[author]} par ${author === "rule" ? "la règle" : author === "scout" ? "Scout" : `le ${AUTHOR_LABELS[author]}`}`);
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

function entry(item: RecapEntry): Inline[] {
  const name = item.name?.trim() || item.email;
  const who = item.company?.trim() ? `${name} (${item.company.trim()})` : name;
  const reason = item.reasonCode ? REASON_LABELS[item.reasonCode] : "motif non précisé";
  return [
    `${who}, ${SOURCE_LABELS[item.source]} du ${formatParisDate(new Date(item.receivedAt))} : ${reason}`,
    ...(item.excerpt ? [` « ${item.excerpt} »`] : []),
    " ",
    link("Repêcher", item.mailto),
    ` (lien direct : ${item.directLink})`,
  ];
}

export function weeklyRecapEmail(recap: Recap, _ctx: ConsultantRenderContext): EmailMessage {
  const { requests, attendance, verdictDelay } = recap;
  const answered = attendance.absent + attendance.relevant + attendance.not_relevant;

  const figures = kv(
    ["Demandes", `${requests.total}${requests.rescued > 0 ? `, dont ${requests.rescued} repêchée${requests.rescued > 1 ? "s" : ""}` : ""}`],
    ["Qualifiés", String(recap.qualified)],
    ["Écartés", `${recap.screenedOut.total}${authors(recap.screenedOut.byAuthor)}`],
    ["Avis demandés", String(recap.reviewsRequested)],
    [
      "Présence",
      `${answered + attendance.unknown} rendez-vous : ${attendance.relevant} pertinent${attendance.relevant > 1 ? "s" : ""}, ${attendance.not_relevant} pas pertinent${attendance.not_relevant > 1 ? "s" : ""}, ${attendance.absent} absent${attendance.absent > 1 ? "s" : ""}, ${attendance.unknown} non renseigné${attendance.unknown > 1 ? "s" : ""}`,
    ],
    [
      "Délai de verdict",
      verdictDelay.medianMs === null
        ? "—"
        : `médiane ${minutes(verdictDelay.medianMs)}, ${percent(verdictDelay.under5MinShare ?? 0)} en moins de 5 min (hors doute)`,
    ],
  );

  const blocks: Block[] = [p(`Semaine ${period(recap)}.`), heading("Les chiffres"), figures, heading("Écartés à repêcher")];
  if (recap.list.length === 0) {
    blocks.push(p("Aucun écarté à revoir cette semaine."));
  } else {
    blocks.push(
      p("« Repêcher » ouvre un email déjà rédigé, avec un lien de réservation directe : le rendez-vous sera confirmé sans analyse."),
      list(...recap.list.map(entry)),
    );
  }

  return {
    subject: `Récap Scout : semaine ${period(recap)}`,
    preheader: `${requests.total} demande${requests.total > 1 ? "s" : ""}, ${recap.list.length} écarté${recap.list.length > 1 ? "s" : ""} à revoir.`,
    greeting: "",
    blocks,
  };
}
