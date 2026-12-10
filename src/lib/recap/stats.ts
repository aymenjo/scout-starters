import type { ConsultantConfig } from "@/config/consultant";
import { directBookingLink, rescueMailto } from "@/config/rescue";
import type { Attendance, DecisionAuthor, InquirySource, InquiryStatus, ReasonCode } from "@/lib/domain/types";

/**
 * Chiffres et liste du récap de la semaine, calculés sans effet à partir de
 * ce que relit `getRecapData` sur la fenêtre [from, to).
 */

/** Demande reçue dans la fenêtre. */
export interface RecapInquiry {
  id: string;
  source: InquirySource;
  status: InquiryStatus;
  decidedBy: DecisionAuthor | null;
  decidedAt: string | null;
  reasonCode: ReasonCode | null;
  reason: string | null;
  receivedAt: string;
  verdictSentAt: string | null;
  prospect: {
    name: string | null;
    email: string;
    company: string | null;
    unsubscribedAt: string | null;
    /** Dernière demande du prospect, toutes dates confondues. */
    lastReceivedAt: string;
  };
}

/** Rendez-vous terminé dans la fenêtre (présence attendue). */
export interface RecapMeeting {
  attendance: Attendance | null;
}

export interface RecapData {
  inquiries: RecapInquiry[];
  /** Avis demandés au consultant dans la fenêtre. */
  reviewsRequested: number;
  meetings: RecapMeeting[];
}

export interface RecapEntry {
  name: string | null;
  email: string;
  company: string | null;
  source: InquirySource;
  reasonCode: ReasonCode | null;
  decidedBy: DecisionAuthor;
  /** Raison enregistrée, abrégée. */
  excerpt: string | null;
  receivedAt: string;
  mailto: string;
  directLink: string;
}

export interface Recap {
  from: string;
  to: string;
  requests: { total: number; rescued: number };
  qualified: number;
  screenedOut: { total: number; byAuthor: Partial<Record<DecisionAuthor, number>> };
  reviewsRequested: number;
  attendance: Record<Attendance | "unknown", number>;
  verdictDelay: { count: number; medianMs: number | null; under5MinShare: number | null };
  list: RecapEntry[];
}

const EXCERPT_LIMIT = 180;
const FAST_VERDICT_MS = 5 * 60_000;
/** Écartés que Scout a décidés seul : ceux qui méritent un second regard. */
const AUTOMATIC: readonly DecisionAuthor[] = ["rule", "scout"];

function excerpt(reason: string | null): string | null {
  const clean = reason?.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  return clean.length <= EXCERPT_LIMIT ? clean : `${clean.slice(0, EXCERPT_LIMIT - 1).trimEnd()}…`;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

const isScreenedOut = (inquiry: RecapInquiry) => inquiry.status === "screened_out" || inquiry.status === "not_qualified";

/** Qualifiée, y compris une demande qualifiée puis remplacée par une nouvelle réservation. */
const isQualified = (inquiry: RecapInquiry) =>
  inquiry.status === "qualified" || (inquiry.status === "replaced" && inquiry.decidedAt !== null);

const isAutomatic = (inquiry: RecapInquiry) => inquiry.decidedBy !== null && AUTOMATIC.includes(inquiry.decidedBy);

export function computeRecap(data: RecapData, window: { from: Date; to: Date }, consultant: ConsultantConfig): Recap {
  const { inquiries } = data;
  const screened = inquiries.filter(isScreenedOut);
  const byAuthor: Partial<Record<DecisionAuthor, number>> = {};
  for (const inquiry of screened) {
    const author = inquiry.decidedBy ?? "scout";
    byAuthor[author] = (byAuthor[author] ?? 0) + 1;
  }

  const attendance: Recap["attendance"] = { absent: 0, relevant: 0, not_relevant: 0, unknown: 0 };
  for (const meeting of data.meetings) attendance[meeting.attendance ?? "unknown"] += 1;

  // Délai de verdict des demandes tranchées sans doute (règle ou Scout).
  const delays = inquiries
    .filter((i) => isAutomatic(i) && i.verdictSentAt !== null)
    .map((i) => Date.parse(i.verdictSentAt!) - Date.parse(i.receivedAt));

  // Liste : écartés par Scout seul, sauf désinscrits et prospects revenus depuis.
  const list = screened
    .filter(isAutomatic)
    .filter((i) => i.prospect.unsubscribedAt === null && Date.parse(i.prospect.lastReceivedAt) <= Date.parse(i.receivedAt))
    .sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt))
    .map(
      (i): RecapEntry => ({
        name: i.prospect.name,
        email: i.prospect.email,
        company: i.prospect.company,
        source: i.source,
        reasonCode: i.reasonCode,
        decidedBy: i.decidedBy as DecisionAuthor,
        excerpt: excerpt(i.reason),
        receivedAt: i.receivedAt,
        mailto: rescueMailto(consultant, i.prospect),
        directLink: directBookingLink(consultant, i.prospect),
      }),
    );

  return {
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    requests: { total: inquiries.length, rescued: inquiries.filter((i) => i.source === "direct_link").length },
    qualified: inquiries.filter(isQualified).length,
    screenedOut: { total: screened.length, byAuthor },
    reviewsRequested: data.reviewsRequested,
    attendance,
    verdictDelay: {
      count: delays.length,
      medianMs: median(delays),
      under5MinShare: delays.length > 0 ? delays.filter((ms) => ms < FAST_VERDICT_MS).length / delays.length : null,
    },
    list,
  };
}
