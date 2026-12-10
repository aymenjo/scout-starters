import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Json } from "@/lib/db/database.types";
import { log } from "@/lib/log";
import { companySite } from "../site";
import { BRIEF_SYSTEM_PROMPT, buildBriefMessage } from "./prompt";
import { failedBrief, keepQuestions, type BriefContent, type BriefGenerator, type BriefInput } from "./types";

/** Sortie structurée attendue de Claude. */
export const BriefOutputSchema = z.object({
  summary_line: z.string(),
  questions: z.array(z.string()),
  company_notes: z.string().nullable(),
});

/** Budget total de la génération, reprises comprises : la fiche part 1 h avant, jamais en retard. */
const TOTAL_BUDGET_MS = 150_000;
/** Reprises d'un tour mis en pause par la lecture du site (pause_turn). */
const MAX_RESUMES = 2;
/** Pages lues sur le site, au plus. */
const MAX_FETCHES = 3;

function describeError(error: unknown): string {
  if (error instanceof Anthropic.APIError) return `API Claude ${error.status ?? "sans statut"}`;
  if (error instanceof Error) return error.name;
  return "erreur inconnue";
}

/** Au moins une page du site a été lue (et non une erreur de lecture). */
function fetchedSite(content: readonly Anthropic.Beta.BetaContentBlock[]): boolean {
  return content.some((block) => block.type === "web_fetch_tool_result" && block.content.type === "web_fetch_result");
}

export function createClaudeBriefGenerator(options: { client: Anthropic; model: string; now?: () => number }): BriefGenerator {
  const { client, model } = options;
  const now = options.now ?? Date.now;

  return {
    name: "claude",
    async generate(input: BriefInput): Promise<BriefContent> {
      const site = companySite(input.website);
      const deadline = now() + TOTAL_BUDGET_MS;
      const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: buildBriefMessage(input, site) }];
      let siteRead = false;

      try {
        for (let attempt = 0; ; attempt++) {
          const remaining = deadline - now();
          if (remaining <= 0) return failedBrief("claude", "délai dépassé", site?.url ?? null);

          const response = await client.beta.messages.parse(
            {
              model,
              max_tokens: 16000,
              // Refus du modèle : nouvel essai côté serveur sur le modèle recommandé.
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
              output_config: { effort: "medium", format: betaZodOutputFormat(BriefOutputSchema) },
              system: BRIEF_SYSTEM_PROMPT,
              messages,
              ...(site
                ? {
                    tools: [
                      {
                        type: "web_fetch_20260209" as const,
                        name: "web_fetch" as const,
                        max_uses: MAX_FETCHES,
                        allowed_domains: [site.host],
                        citations: { enabled: false },
                      },
                    ],
                  }
                : {}),
            },
            { timeout: remaining },
          );
          siteRead ||= fetchedSite(response.content);

          // Lecture du site en cours : on renvoie le tour tel quel, le serveur reprend.
          if (response.stop_reason === "pause_turn" && attempt < MAX_RESUMES) {
            messages.push({ role: "assistant", content: response.content });
            continue;
          }
          if (response.stop_reason === "refusal") {
            log.warn("brief.refusal", { model: response.model, category: response.stop_details?.category ?? null });
            return failedBrief("claude", "refus du modèle", site?.url ?? null);
          }
          if (response.stop_reason === "max_tokens") return failedBrief("claude", "réponse tronquée", site?.url ?? null);
          if (response.stop_reason === "pause_turn") return failedBrief("claude", "lecture du site trop longue", site?.url ?? null);

          const output = response.parsed_output;
          if (!output) return failedBrief("claude", "réponse illisible", site?.url ?? null);

          // Notes sur l'entreprise : seulement si une page du site a vraiment été lue.
          const companyNotes = siteRead ? output.company_notes?.trim() || null : null;
          return {
            generator: "claude",
            summaryLine: output.summary_line.trim() || null,
            questions: keepQuestions(output.questions),
            companyNotes,
            companyUrl: site?.url ?? null,
            error: site && !companyNotes ? "site injoignable ou illisible" : null,
            output: output as unknown as Json,
          };
        }
      } catch (error) {
        log.error("brief.failed", { model, err: error });
        return failedBrief("claude", describeError(error), site?.url ?? null);
      }
    },
  };
}
