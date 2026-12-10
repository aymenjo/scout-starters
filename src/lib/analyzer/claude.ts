import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { Constants } from "@/lib/db/database.types";
import type { Analysis } from "@/lib/domain/decision";
import { log } from "@/lib/log";
import { buildUserMessage, SYSTEM_PROMPT } from "./prompt";
import { failedAnalysis, type AnalysisInput, type Analyzer } from "./types";

/** Sortie structurée attendue de Claude. */
export const AnalysisOutputSchema = z.object({
  verdict: z.enum(["qualified", "not_qualified", "review"]),
  reason_code: z.enum(Constants.public.Enums.reason_code).nullable(),
  reason: z.string(),
  summary: z.string(),
});

/** Une demande doit être tranchée en moins de 5 minutes, nouvel essai compris. */
const REQUEST_TIMEOUT_MS = 90_000;

function describeError(error: unknown): string {
  if (error instanceof Anthropic.APIError) return `API Claude ${error.status ?? "sans statut"}`;
  if (error instanceof Error) return error.name;
  return "erreur inconnue";
}

export function createClaudeAnalyzer(options: { client: Anthropic; model: string }): Analyzer {
  const { client, model } = options;

  return {
    name: "claude",
    async analyze(input: AnalysisInput): Promise<Analysis> {
      try {
        const response = await client.beta.messages.parse(
          {
            model,
            max_tokens: 16000,
            // Refus du modèle : nouvel essai côté serveur sur le modèle recommandé.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: "medium", format: betaZodOutputFormat(AnalysisOutputSchema) },
            system: SYSTEM_PROMPT,
            messages: [{ role: "user", content: buildUserMessage(input) }],
          },
          { timeout: REQUEST_TIMEOUT_MS },
        );

        if (response.stop_reason === "refusal") {
          log.warn("analyzer.refusal", { model: response.model, category: response.stop_details?.category ?? null });
          return failedAnalysis("refus du modèle");
        }
        if (response.stop_reason === "max_tokens") return failedAnalysis("réponse tronquée");

        const output = response.parsed_output;
        if (!output) return failedAnalysis("réponse illisible");

        return {
          verdict: output.verdict,
          reasonCode: output.reason_code,
          reason: output.reason,
          summary: output.summary,
        };
      } catch (error) {
        log.error("analyzer.failed", { model, err: error });
        return failedAnalysis(describeError(error));
      }
    },
  };
}
