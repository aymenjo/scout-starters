import type { Json } from "@/lib/db/database.types";
import type { Answers, InquirySource } from "@/lib/domain/types";

/** Ce que lit le générateur de fiche : la demande, jamais d'historique ni de donnée de contact. */
export interface BriefInput {
  source: InquirySource;
  company: string | null;
  role: string | null;
  website: string | null;
  answers: Answers;
  /** Raison du verdict (règle, Scout ou consultant). */
  reason: string | null;
  /** Synthèse de l'analyse, si elle existe. */
  summary: string | null;
}

/**
 * Parties générées de la fiche. Ne lève jamais : une partie manquante est
 * nulle (ou vide) et `error` dit pourquoi ; la fiche part quand même.
 */
export interface BriefContent {
  generator: string;
  /** Synthèse du besoin en une ligne. */
  summaryLine: string | null;
  /** 3 questions à poser, au plus. */
  questions: string[];
  /** Quelques lignes lues sur le site public ; null sans site, ou site injoignable. */
  companyNotes: string | null;
  companyUrl: string | null;
  error: string | null;
  /** Sortie brute, pour l'audit. */
  output: Json | null;
}

export interface BriefGenerator {
  readonly name: string;
  generate(input: BriefInput): Promise<BriefContent>;
}

export const MAX_QUESTIONS = 3;

/** Questions nettoyées : non vides, 3 au plus. */
export function keepQuestions(questions: readonly string[]): string[] {
  return questions
    .map((question) => question.trim())
    .filter(Boolean)
    .slice(0, MAX_QUESTIONS);
}

/** Échec complet : la fiche part avec les réponses et la raison du verdict seulement. */
export function failedBrief(generator: string, error: string, companyUrl: string | null = null): BriefContent {
  return { generator, summaryLine: null, questions: [], companyNotes: null, companyUrl, error, output: null };
}
