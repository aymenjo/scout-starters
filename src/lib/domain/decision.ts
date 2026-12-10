import { answerLabels } from "@/config/booking-fields";
import { formatParisDateTime } from "@/lib/dates";
import type { ScreeningMatch } from "@/lib/domain/screening";
import type { AlternativeKind, DecisionAuthor, ReasonCode } from "@/lib/domain/types";

/**
 * Règles de décision, pures. Invariant : un doute ou un échec d'analyse
 * n'aboutit jamais à un refus. Il est soumis au consultant (`in_review`),
 * puis confirmé par défaut sans réponse à l'échéance.
 */

export type Verdict = "qualified" | "not_qualified" | "review";

export interface Analysis {
  verdict: Verdict;
  reasonCode: ReasonCode | null;
  /** Raison du verdict, pour le consultant (jamais envoyée au prospect). */
  reason: string;
  /** Synthèse du besoin. */
  summary: string;
  /** Présent si l'analyse a échoué (API, JSON invalide, refus du modèle…). */
  error?: string;
}

export interface Decision {
  status: "qualified" | "not_qualified" | "in_review";
  /**
   * `decide` produit `scout`, ou null pour un doute (pas encore tranché) ;
   * une décision relue peut venir d'ailleurs (consultant, défaut).
   */
  decidedBy: DecisionAuthor | null;
  /** Doute : motif proposé par l'analyse, repris si le consultant refuse. */
  reasonCode: ReasonCode | null;
  reason: string;
  summary: string | null;
  /** Doute : alternative envoyée si le consultant refuse. */
  alternative: AlternativeKind | null;
}

/** Démarrage lointain ou inconnu → « revenez quand le projet sera mûr » ; sinon ressources gratuites. */
export function alternativeFor(reasonCode: ReasonCode): AlternativeKind {
  return reasonCode === "start_too_far" || reasonCode === "start_unknown" ? "come_back_later" : "free_resources";
}

export function decide(analysis: Analysis): Decision {
  const summary = analysis.summary.trim() || null;
  const reason = analysis.reason.trim();

  if (analysis.verdict === "qualified" && !analysis.error) {
    return { status: "qualified", decidedBy: "scout", reasonCode: null, reason, summary, alternative: null };
  }

  // Un refus exige un motif : sans motif, c'est un doute.
  if (analysis.verdict === "not_qualified" && !analysis.error && analysis.reasonCode) {
    return {
      status: "not_qualified",
      decidedBy: "scout",
      reasonCode: analysis.reasonCode,
      reason,
      summary,
      alternative: alternativeFor(analysis.reasonCode),
    };
  }

  // Doute ou échec : soumis au consultant. « Refuser » reprendra le motif
  // proposé par l'analyse, sinon `other` avec les ressources gratuites.
  const why = analysis.error
    ? `Analyse impossible (${analysis.error})`
    : `Doute : ${reason.replace(/[.\s]+$/, "") || "sans raison donnée"}`;
  return {
    status: "in_review",
    decidedBy: null,
    reasonCode: analysis.reasonCode,
    reason: `${why}.`,
    summary,
    alternative: alternativeFor(analysis.reasonCode ?? "other"),
  };
}

/** Cas évident (src/config/screening.ts) : refusé par la règle, sans appel à Claude. */
export function ruleDecision(match: ScreeningMatch): Decision {
  return {
    status: "not_qualified",
    decidedBy: "rule",
    reasonCode: match.reasonCode,
    reason: `Cas évident : ${answerLabels[match.question]} « ${match.label} ».`,
    summary: null,
    alternative: alternativeFor(match.reasonCode),
  };
}

/**
 * Réservation par l'event caché « Rendez-vous direct » (lien « Repêcher ») :
 * le consultant l'a voulue, elle est confirmée sans analyse ni règle.
 */
export function directDecision(): Decision {
  return {
    status: "qualified",
    decidedBy: "consultant",
    reasonCode: null,
    reason: "Rendez-vous direct (lien « Repêcher ») : confirmé sans analyse.",
    summary: null,
    alternative: null,
  };
}

/**
 * Prospect déjà absent à un rendez-vous (dernière présence renseignée) :
 * un qualifié passe en doute, un doute reste un doute avec la mention, un
 * refus reste un refus.
 */
export function withNoShowHistory(decision: Decision, lastAbsentStartAt: Date | null): Decision {
  if (!lastAbsentStartAt) return decision;
  const absent = `absent au rendez-vous du ${formatParisDateTime(lastAbsentStartAt)}`;
  const reason = decision.reason.replace(/[.\s]+$/, "");

  if (decision.status === "qualified") {
    return {
      ...decision,
      status: "in_review",
      decidedBy: null,
      reasonCode: null,
      reason: `Doute : ${absent}${reason ? ` ; sinon qualifié (${reason})` : ""}.`,
      alternative: alternativeFor("other"),
    };
  }
  if (decision.status === "in_review") {
    return { ...decision, reason: `${reason}. ${absent.charAt(0).toUpperCase()}${absent.slice(1)}.` };
  }
  return decision;
}
