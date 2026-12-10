import type { Analysis } from "@/lib/domain/decision";
import type { Answers } from "@/lib/domain/types";

/** Ce que l'analyse lit d'une demande : les réponses et le contexte déclaré. */
export interface AnalysisInput {
  answers: Answers;
  company: string | null;
  role: string | null;
  website: string | null;
}

/**
 * Analyse des réponses. Ne lève jamais : toute erreur (API, JSON invalide,
 * refus du modèle) donne un verdict `review` avec `error` renseigné.
 */
export interface Analyzer {
  name: string;
  analyze(input: AnalysisInput): Promise<Analysis>;
}

export function failedAnalysis(error: string): Analysis {
  return { verdict: "review", reasonCode: null, reason: "", summary: "", error };
}
