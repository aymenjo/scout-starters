import type { AlternativeKind, DecisionAuthor, ReasonCode } from "@/lib/domain/types";

/**
 * Règles de décision, pures. Invariant : un doute ou un échec d'analyse
 * n'aboutit jamais à un refus. En phase 1, il est confirmé par défaut
 * (auteur `default`) ; la phase 2 le soumettra au consultant.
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
  status: "qualified" | "not_qualified";
  /** `decide` ne produit que `scout` ou `default` ; une décision relue peut venir d'ailleurs. */
  decidedBy: DecisionAuthor;
  reasonCode: ReasonCode | null;
  reason: string;
  summary: string | null;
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

  // Doute ou échec : confirmé par défaut, motif conservé pour information.
  const why = analysis.error
    ? `Analyse impossible (${analysis.error})`
    : `Doute : ${reason.replace(/[.\s]+$/, "") || "sans raison donnée"}`;
  return {
    status: "qualified",
    decidedBy: "default",
    reasonCode: analysis.reasonCode,
    reason: `${why}. Confirmé par défaut.`,
    summary,
    alternative: null,
  };
}
