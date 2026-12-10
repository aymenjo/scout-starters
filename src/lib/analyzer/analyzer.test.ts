import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import type { Answers } from "@/lib/domain/types";
import { createClaudeAnalyzer } from "./claude";
import { createFakeAnalyzer } from "./fake";
import { buildUserMessage } from "./prompt";
import type { AnalysisInput } from "./types";

const answers: Answers = {
  companySize: "De 10 à 50 personnes",
  budget: "De 3 000 à 10 000 € HT",
  start: "Dans les 3 mois",
  decisionMaker: "Moi",
  need: "Automatiser la saisie des commandes.",
};
const input: AnalysisInput = { answers, company: "Atelier Moreau", role: "Dirigeante", website: null };
const withNeed = (need: string): AnalysisInput => ({ ...input, answers: { ...answers, need } });

describe("analyseur simulé", () => {
  const analyzer = createFakeAnalyzer();

  it("sans marqueur ou [qualifie] → qualifié", async () => {
    expect((await analyzer.analyze(input)).verdict).toBe("qualified");
    const result = await analyzer.analyze(withNeed("[qualifie] Former l'équipe."));
    expect(result).toMatchObject({ verdict: "qualified", summary: "Former l'équipe." });
  });

  it("[non-qualifie:<motif>] → non qualifié avec ce motif, out_of_scope par défaut", async () => {
    expect(await analyzer.analyze(withNeed("[non-qualifie:start_too_far] Plus tard."))).toMatchObject({
      verdict: "not_qualified",
      reasonCode: "start_too_far",
    });
    expect((await analyzer.analyze(withNeed("[non-qualifie] Hors sujet."))).reasonCode).toBe("out_of_scope");
    expect((await analyzer.analyze(withNeed("[non-qualifie:inconnu] ?"))).reasonCode).toBe("out_of_scope");
  });

  it("[doute] → doute ; [echec] → échec", async () => {
    expect((await analyzer.analyze(withNeed("[doute] On verra."))).verdict).toBe("review");
    const failed = await analyzer.analyze(withNeed("[echec] Peu importe."));
    expect(failed).toMatchObject({ verdict: "review", error: "échec simulé" });
  });
});

function fakeClient(parse: (...args: unknown[]) => unknown) {
  return { beta: { messages: { parse: vi.fn(parse) } } } as unknown as Anthropic & {
    beta: { messages: { parse: ReturnType<typeof vi.fn> } };
  };
}

describe("analyseur Claude", () => {
  it("demande une sortie structurée au modèle configuré, avec repli en cas de refus", async () => {
    const client = fakeClient(async () => ({
      stop_reason: "end_turn",
      model: "claude-opus-5-5",
      parsed_output: { verdict: "not_qualified", reason_code: "budget_below_minimum", reason: "Budget trop bas.", summary: "Petit projet." },
    }));
    const analyzer = createClaudeAnalyzer({ client, model: "claude-opus-5-5" });

    expect(await analyzer.analyze(input)).toEqual({
      verdict: "not_qualified",
      reasonCode: "budget_below_minimum",
      reason: "Budget trop bas.",
      summary: "Petit projet.",
    });

    const [params] = client.beta.messages.parse.mock.calls[0] as [Record<string, unknown>];
    expect(params).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default" });
    expect(params.betas).toContain("server-side-fallback-2026-07-01");
    expect((params.output_config as { format?: { type?: string } }).format?.type).toBe("json_schema");
    expect(JSON.stringify(params.messages)).toContain("Automatiser la saisie des commandes.");
  });

  it("refus, réponse tronquée ou illisible → doute avec erreur", async () => {
    const cases = [
      { stop_reason: "refusal", stop_details: { category: "cyber" }, parsed_output: null },
      { stop_reason: "max_tokens", parsed_output: null },
      { stop_reason: "end_turn", parsed_output: null },
    ];
    for (const response of cases) {
      const analyzer = createClaudeAnalyzer({ client: fakeClient(async () => response), model: "m" });
      const result = await analyzer.analyze(input);
      expect(result.verdict).toBe("review");
      expect(result.error).toBeTruthy();
    }
  });

  it("erreur de l'API → doute, sans lever", async () => {
    const error = new Anthropic.RateLimitError(429, { type: "error" }, "rate limited", new Headers());
    const analyzer = createClaudeAnalyzer({
      client: fakeClient(async () => {
        throw error;
      }),
      model: "m",
    });
    await expect(analyzer.analyze(input)).resolves.toMatchObject({ verdict: "review", error: "API Claude 429" });
  });
});

describe("message d'analyse", () => {
  it("balise les réponses comme données et signale les réponses manquantes", () => {
    const message = buildUserMessage({ ...input, answers: { ...answers, budget: null } });
    expect(message).toContain("<demande>");
    expect(message).toContain("Budget : (sans réponse)");
    expect(message).toContain("Entreprise : Atelier Moreau");
    expect(message.trim().endsWith("</demande>")).toBe(true);
  });
});
