import {
  SCREENING_PRIORITY,
  screeningOptions,
  screeningRules,
  type ClosedQuestion,
  type ScreeningQuestion,
  type ScreeningReason,
} from "@/config/screening";
import type { Answers } from "@/lib/domain/types";

/**
 * Cas évidents, purs : une réponse à une question fermée qui écarte d'office
 * (src/config/screening.ts). « Qui décide » et le besoin n'écartent jamais.
 * Une option inconnue (libellés modifiés dans Cal.com) n'écarte pas non
 * plus : Claude décide, jamais de refus à tort.
 */

/** Libellé ramené à une forme comparable : casse, NFC, espaces insécables et fines, apostrophes. */
export function normalizeLabel(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[     ]/g, " ")
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fr");
}

export interface ScreeningCriterion {
  question: ScreeningQuestion;
  /** Option telle que configurée. */
  label: string;
  reasonCode: ScreeningReason;
}

export interface ScreeningMatch extends ScreeningCriterion {
  /** Tous les critères qui écartent, par priorité (le premier est retenu). */
  matched: ScreeningCriterion[];
}

const SCREENING_QUESTIONS = Object.keys(screeningRules) as ScreeningQuestion[];

function criterionFor(question: ScreeningQuestion, value: string | null | undefined): ScreeningCriterion | null {
  if (!value) return null;
  const normalized = normalizeLabel(value);
  const rules = screeningRules[question] as Record<string, ScreeningReason>;
  for (const [label, reasonCode] of Object.entries(rules)) {
    if (normalizeLabel(label) === normalized) return { question, label, reasonCode };
  }
  return null;
}

/** Cas évident des réponses, ou null. */
export function screen(answers: Partial<Answers>): ScreeningMatch | null {
  const matched = SCREENING_QUESTIONS.map((question) => criterionFor(question, answers[question]))
    .filter((criterion): criterion is ScreeningCriterion => criterion !== null)
    .sort((a, b) => SCREENING_PRIORITY.indexOf(a.reasonCode) - SCREENING_PRIORITY.indexOf(b.reasonCode));
  const [first] = matched;
  return first ? { ...first, matched } : null;
}

/** Réponses à une question fermée qui ne correspondent à aucune option connue. */
export function unknownOptions(answers: Partial<Answers>): Array<{ question: ClosedQuestion; value: string }> {
  return (Object.keys(screeningOptions) as ClosedQuestion[]).flatMap((question) => {
    const value = answers[question];
    if (!value) return [];
    const known = (screeningOptions[question] as readonly string[]).some((option) => normalizeLabel(option) === normalizeLabel(value));
    return known ? [] : [{ question, value }];
  });
}
