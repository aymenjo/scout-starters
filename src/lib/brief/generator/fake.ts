import { companySite } from "../site";
import { failedBrief, keepQuestions, type BriefContent, type BriefGenerator, type BriefInput } from "./types";

/**
 * Générateur simulé, déterministe (dev et tests) :
 * - `[fiche-echec]` dans le besoin → échec complet ;
 * - sans site valide → pas de partie entreprise ;
 * - un site dont l'hôte contient `injoignable` → partie entreprise manquante.
 */
export const FICHE_FAILURE_MARKER = "[fiche-echec]";

function firstSentence(value: string | null): string | null {
  const clean = value?.replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const [sentence] = clean.split(/(?<=[.!?])\s/);
  return sentence ?? clean;
}

export function createFakeBriefGenerator(): BriefGenerator {
  return {
    name: "fake",
    async generate(input: BriefInput): Promise<BriefContent> {
      const site = companySite(input.website);
      if (input.answers.need?.includes(FICHE_FAILURE_MARKER)) return failedBrief("fake", "échec simulé", site?.url ?? null);

      const need = firstSentence(input.answers.need) ?? firstSentence(input.summary);
      const summaryLine = need ? `Besoin : ${need}` : null;
      const questions = keepQuestions([
        "Qu'est-ce qui vous a décidé à lancer ce projet maintenant ?",
        "Comment ce travail se fait-il aujourd'hui, et qui s'en charge ?",
        "À quoi verrez-vous, dans six mois, que le projet a réussi ?",
      ]);

      let companyNotes: string | null = null;
      let error: string | null = null;
      if (site) {
        if (site.host.includes("injoignable")) error = "site injoignable (simulé)";
        else companyNotes = `Notes simulées sur ${site.host} : activité, clients et offre lus sur la page d'accueil.`;
      }

      return {
        generator: "fake",
        summaryLine,
        questions,
        companyNotes,
        companyUrl: site?.url ?? null,
        error,
        output: { summaryLine, questions, companyNotes },
      };
    },
  };
}
