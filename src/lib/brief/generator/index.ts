import Anthropic from "@anthropic-ai/sdk";
import { getEnv } from "@/lib/env";
import { createClaudeBriefGenerator } from "./claude";
import { createFakeBriefGenerator } from "./fake";
import type { BriefGenerator } from "./types";

export type { BriefContent, BriefGenerator, BriefInput } from "./types";

let generator: BriefGenerator | undefined;

/** Claude et lecture du site en prod (BRIEF_MODE=live), générateur simulé en local. */
export function getBriefGenerator(): BriefGenerator {
  if (!generator) {
    const env = getEnv();
    generator =
      env.BRIEF_MODE === "live"
        ? createClaudeBriefGenerator({
            client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 }),
            model: env.ANTHROPIC_MODEL,
          })
        : createFakeBriefGenerator();
  }
  return generator;
}
