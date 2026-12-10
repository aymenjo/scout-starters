import { Constants } from "@/lib/db/database.types";
import type { Analysis } from "@/lib/domain/decision";
import type { ReasonCode } from "@/lib/domain/types";
import { failedAnalysis, type Analyzer } from "./types";

/**
 * Analyseur simulé (local et tests), déterministe. Il lit un marqueur dans
 * le besoin :
 * - `[qualifie]` ou aucun marqueur → qualifié
 * - `[non-qualifie]` → non qualifié, motif out_of_scope ;
 *   `[non-qualifie:start_too_far]` → avec ce motif
 * - `[doute]` → doute
 * - `[echec]` → échec d'analyse
 */
const MARKER = /\[(qualifie|non-qualifie(?::([a-z_]+))?|doute|echec)\]/i;
const REASON_CODES: readonly string[] = Constants.public.Enums.reason_code;

function summaryOf(need: string | null): string {
  return (need ?? "").replace(MARKER, "").trim().slice(0, 300);
}

export function createFakeAnalyzer(): Analyzer {
  return {
    name: "fake",
    async analyze({ answers }): Promise<Analysis> {
      const match = answers.need?.match(MARKER);
      const marker = match?.[1]?.toLowerCase() ?? "qualifie";
      const summary = summaryOf(answers.need);

      if (marker === "echec") return failedAnalysis("échec simulé");
      if (marker === "doute") {
        return { verdict: "review", reasonCode: "unclear_need", reason: "Doute simulé.", summary };
      }
      if (marker.startsWith("non-qualifie")) {
        const code = match?.[2]?.toLowerCase();
        const reasonCode = (code && REASON_CODES.includes(code) ? code : "out_of_scope") as ReasonCode;
        return { verdict: "not_qualified", reasonCode, reason: `Non qualifié simulé (${reasonCode}).`, summary };
      }
      return { verdict: "qualified", reasonCode: null, reason: "Qualifié simulé.", summary };
    },
  };
}
