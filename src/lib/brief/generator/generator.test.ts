import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import type { Answers } from "@/lib/domain/types";
import { companySite } from "../site";
import { createClaudeBriefGenerator } from "./claude";
import { createFakeBriefGenerator } from "./fake";
import type { BriefInput } from "./types";

const answers: Answers = {
  companySize: "11 à 50 personnes",
  budget: "De 3 000 à 10 000 € HT",
  start: "Dans les 3 mois",
  decisionMaker: "Moi",
  need: "Automatiser la saisie des bons de commande. Nous perdons deux jours par mois.",
};
const input = (patch: Partial<BriefInput> = {}): BriefInput => ({
  source: "booking",
  company: "Atelier Moreau",
  role: "Gérante",
  website: "https://www.atelier-moreau.fr",
  answers,
  reason: "Besoin clair, dans le périmètre.",
  summary: null,
  ...patch,
});

describe("site de l'entreprise", () => {
  it("accepte un domaine, ajoute le schéma, retire « www. » du domaine autorisé", () => {
    expect(companySite("atelier-moreau.fr")).toEqual({ url: "https://atelier-moreau.fr/", host: "atelier-moreau.fr" });
    expect(companySite(" https://www.Atelier-Moreau.fr/contact ")).toEqual({
      url: "https://www.atelier-moreau.fr/contact",
      host: "atelier-moreau.fr",
    });
  });

  it("refuse l'absent, le local, les adresses IP et les autres schémas", () => {
    for (const value of [null, "", "  ", "localhost", "http://192.168.1.10", "ftp://exemple.fr", "javascript:alert(1)", "imprimerie.local"]) {
      expect(companySite(value)).toBeNull();
    }
  });
});

describe("générateur simulé", () => {
  const fake = createFakeBriefGenerator();

  it("synthèse, 3 questions et notes sur le site", async () => {
    const brief = await fake.generate(input());
    expect(brief).toMatchObject({
      generator: "fake",
      summaryLine: "Besoin : Automatiser la saisie des bons de commande.",
      companyUrl: "https://www.atelier-moreau.fr/",
      error: null,
    });
    expect(brief.questions).toHaveLength(3);
    expect(brief.companyNotes).toContain("atelier-moreau.fr");
  });

  it("sans site → pas de partie entreprise, sans erreur ; site injoignable → partie manquante", async () => {
    expect(await fake.generate(input({ website: null }))).toMatchObject({ companyNotes: null, companyUrl: null, error: null });
    expect(await fake.generate(input({ website: "https://site-injoignable.example" }))).toMatchObject({
      companyNotes: null,
      error: "site injoignable (simulé)",
    });
  });

  it("[fiche-echec] → échec complet", async () => {
    const brief = await fake.generate(input({ answers: { ...answers, need: "[fiche-echec] Automatiser." } }));
    expect(brief).toMatchObject({ summaryLine: null, questions: [], companyNotes: null, error: "échec simulé" });
  });
});

describe("générateur Claude", () => {
  type Parse = Anthropic["beta"]["messages"]["parse"];

  function response(patch: Record<string, unknown>) {
    return { model: "claude-opus-5-5", stop_reason: "end_turn", stop_details: null, content: [], parsed_output: null, ...patch };
  }
  const fetched = { type: "web_fetch_tool_result", tool_use_id: "t1", content: { type: "web_fetch_result", url: "https://atelier-moreau.fr/" } };
  const fetchError = { type: "web_fetch_tool_result", tool_use_id: "t1", content: { type: "web_fetch_tool_result_error", error_code: "url_not_accessible" } };
  const output = {
    summary_line: " Automatiser la saisie des commandes. ",
    questions: ["Q1 ?", " ", "Q2 ?", "Q3 ?", "Q4 ?"],
    company_notes: "Menuiserie de 20 personnes à Lyon.",
  };

  function generator(...responses: Array<Record<string, unknown>>) {
    const parse = vi.fn();
    for (const r of responses) parse.mockResolvedValueOnce(response(r));
    const client = { beta: { messages: { parse: parse as unknown as Parse } } } as unknown as Anthropic;
    return { parse, generator: createClaudeBriefGenerator({ client, model: "claude-opus-5-5" }) };
  }

  it("lit le site (web_fetch limité au domaine) et garde 3 questions", async () => {
    const { parse, generator: g } = generator({ content: [fetched], parsed_output: output });
    const brief = await g.generate(input());
    expect(brief).toMatchObject({
      generator: "claude",
      summaryLine: "Automatiser la saisie des commandes.",
      questions: ["Q1 ?", "Q2 ?", "Q3 ?"],
      companyNotes: "Menuiserie de 20 personnes à Lyon.",
      companyUrl: "https://www.atelier-moreau.fr/",
      error: null,
    });
    const [params] = parse.mock.calls[0]!;
    expect(params).toMatchObject({
      model: "claude-opus-5-5",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      tools: [
        {
          type: "web_fetch_20260209",
          name: "web_fetch",
          max_uses: 3,
          allowed_domains: ["atelier-moreau.fr"],
          citations: { enabled: false },
        },
      ],
    });
    expect(params.messages[0].content).toContain("https://www.atelier-moreau.fr/");
  });

  it("sans site → aucun outil, aucune note sur l'entreprise", async () => {
    const { parse, generator: g } = generator({ parsed_output: output });
    const brief = await g.generate(input({ website: null }));
    expect(parse.mock.calls[0]![0]).not.toHaveProperty("tools");
    expect(brief).toMatchObject({ companyNotes: null, companyUrl: null, error: null });
  });

  it("site non lu → notes écartées même si le modèle en propose, partie signalée manquante", async () => {
    const { generator: g } = generator({ content: [fetchError], parsed_output: output });
    expect(await g.generate(input())).toMatchObject({ companyNotes: null, error: "site injoignable ou illisible" });
  });

  it("pause_turn → le tour est renvoyé tel quel (2 reprises au plus)", async () => {
    const paused = { stop_reason: "pause_turn", content: [{ type: "server_tool_use", id: "t1", name: "web_fetch", input: {} }] };
    const { parse, generator: g } = generator(paused, { content: [fetched], parsed_output: output });
    expect((await g.generate(input())).companyNotes).toBe("Menuiserie de 20 personnes à Lyon.");
    expect(parse).toHaveBeenCalledTimes(2);
    const [second] = parse.mock.calls[1]!;
    expect(second.messages).toHaveLength(2);
    expect(second.messages[1]).toEqual({ role: "assistant", content: paused.content });

    const stuck = generator(paused, paused, paused);
    expect(await stuck.generator.generate(input())).toMatchObject({ summaryLine: null, error: "lecture du site trop longue" });
    expect(stuck.parse).toHaveBeenCalledTimes(3);
  });

  it("refus, réponse tronquée ou erreur → échec complet, sans lever", async () => {
    expect(await generator({ stop_reason: "refusal" }).generator.generate(input())).toMatchObject({
      summaryLine: null,
      questions: [],
      error: "refus du modèle",
    });
    expect(await generator({ stop_reason: "max_tokens" }).generator.generate(input())).toMatchObject({ error: "réponse tronquée" });

    const parse = vi.fn().mockRejectedValue(new Error("réseau"));
    const client = { beta: { messages: { parse } } } as unknown as Anthropic;
    expect(await createClaudeBriefGenerator({ client, model: "m" }).generate(input())).toMatchObject({ error: "Error" });
  });
});
