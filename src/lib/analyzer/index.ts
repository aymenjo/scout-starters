import Anthropic from "@anthropic-ai/sdk";
import { getEnv } from "@/lib/env";
import { createClaudeAnalyzer } from "./claude";
import { createFakeAnalyzer } from "./fake";
import type { Analyzer } from "./types";

export type { AnalysisInput, Analyzer } from "./types";

let analyzer: Analyzer | undefined;

/** Claude en prod (ANALYZER_MODE=live), analyseur simulé en local. */
export function getAnalyzer(): Analyzer {
  if (!analyzer) {
    const env = getEnv();
    analyzer =
      env.ANALYZER_MODE === "live"
        ? createClaudeAnalyzer({
            client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 }),
            model: env.ANTHROPIC_MODEL,
          })
        : createFakeAnalyzer();
  }
  return analyzer;
}
