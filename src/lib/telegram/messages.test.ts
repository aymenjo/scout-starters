import { describe, expect, it } from "vitest";
import {
  alertMessage,
  escapeTelegramHtml,
  optOutNoticeMessage,
  parseCallbackData,
  relaunchResolvedMessage,
  reviewCallbackData,
  reviewPromptMessage,
  reviewRelaunchMessage,
  reviewResolvedMessage,
  TELEGRAM_TEXT_LIMIT,
  type ReviewView,
} from "./messages";

const promptId = "0b6f3c1e-6d3f-4a0e-9c2b-7f1e2d3c4b5a";

const view: ReviewView = {
  promptId,
  prospect: {
    name: "Sarah <Petit>",
    email: "sarah.petit@example.com",
    company: "Petit & Associés",
    role: "Dirigeante",
    website: null,
  },
  startAt: "2026-11-17T13:30:00.000Z",
  dueAt: "2026-11-17T11:30:00.000Z",
  reason: "Doute : Besoin encore flou.",
  summary: "Faire quelque chose avec l'IA.",
  answers: {
    companySize: "De 10 à 50 personnes",
    budget: "De 3 000 à 10 000 € HT",
    start: "Dans les 3 mois",
    decisionMaker: "Mon associé et moi",
    need: "On aimerait faire quelque chose avec l'IA.",
  },
  refusal: { reasonCode: "unclear_need", alternative: "free_resources" },
};

describe("boutons", () => {
  it("callback_data aller-retour, au plus 64 octets", () => {
    const accept = reviewCallbackData("accepted", promptId);
    expect(accept).toBe(`rv:a:${promptId}`);
    expect(Buffer.byteLength(accept)).toBeLessThanOrEqual(64);
    expect(parseCallbackData(accept)).toEqual({ promptId, answer: "accepted" });
    expect(parseCallbackData(reviewCallbackData("refused", promptId))).toEqual({ promptId, answer: "refused" });
  });

  it("rejette un callback_data inconnu ou mal formé", () => {
    for (const data of [null, "", "rv:x:" + promptId, "rv:a:pas-un-uuid", "autre"]) expect(parseCallbackData(data)).toBeNull();
  });
});

describe("avis sur un doute", () => {
  it("identité, créneau, échéance, raison, réponses, besoin, « Si refus », puis les boutons", () => {
    const { text, buttons } = reviewPromptMessage(view);
    expect(text).toContain("<b>Sarah &lt;Petit&gt; (Petit &amp; Associés)</b>");
    expect(text).toContain("Dirigeante · sarah.petit@example.com");
    expect(text).toContain("Créneau : mardi 17 novembre à 14 h 30");
    expect(text).toContain("Sans réponse : confirmé par défaut le mardi 17 novembre à 12 h 30");
    expect(text).toContain("<b>Raison du doute</b> : Besoin encore flou.");
    expect(text).toContain("Budget : De 3 000 à 10 000 € HT");
    expect(text).toContain("Qui décide : Mon associé et moi");
    expect(text).toContain("Besoin : On aimerait faire quelque chose avec l'IA.");
    expect(text).toContain("Si refus : ressources gratuites (motif : besoin flou)");
    expect(buttons).toEqual([
      [
        { text: "✅ Accepter", callbackData: `rv:a:${promptId}` },
        { text: "❌ Refuser", callbackData: `rv:r:${promptId}` },
      ],
    ]);
  });

  it("sans motif proposé : refus avec les ressources gratuites, motif autre", () => {
    const { text } = reviewPromptMessage({ ...view, refusal: { reasonCode: null, alternative: null } });
    expect(text).toContain("Si refus : ressources gratuites (motif : autre)");
  });

  it("besoin tronqué à environ 400 caractères, message sous la limite de Telegram", () => {
    const long = { ...view, answers: { ...view.answers, need: "x".repeat(5000) }, reason: "y".repeat(5000) };
    const { text } = reviewPromptMessage(long);
    expect(text).toContain(`Besoin : ${"x".repeat(399)}…`);
    expect(text).not.toContain("x".repeat(401));
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
  });

  it("relance : échéance et boutons", () => {
    const { text, buttons } = reviewRelaunchMessage(view);
    expect(text).toContain("avis toujours attendu pour Sarah &lt;Petit&gt; (Petit &amp; Associés)");
    expect(text).toContain("confirmé par défaut le mardi 17 novembre à 12 h 30");
    expect(buttons?.[0]).toHaveLength(2);
  });

  it("une fois résolu : la décision en tête, sans boutons", () => {
    const accepted = reviewResolvedMessage(view, "accepted");
    expect(accepted.text.startsWith("✅ <b>Accepté</b>")).toBe(true);
    expect(accepted.text).toContain("Créneau : mardi 17 novembre à 14 h 30");
    expect(accepted.buttons).toBeUndefined();
    expect(reviewResolvedMessage(view, "refused").text).toContain("créneau libéré");
    expect(reviewResolvedMessage(view, "default").text).toContain("confirmé par défaut");
    expect(reviewResolvedMessage(view, "cancelled").text).toContain("Clos");
    expect(relaunchResolvedMessage(view, "default").buttons).toBeUndefined();
  });
});

describe("annonces", () => {
  it("désinscription avec rendez-vous maintenu", () => {
    const { text, buttons } = optOutNoticeMessage({
      name: "Claire",
      email: "claire@example.com",
      company: null,
      startAt: "2026-11-17T13:30:00.000Z",
    });
    expect(text).toBe(
      "🔕 Claire ne veut plus être contacté. Rendez-vous du mardi 17 novembre à 14 h 30 maintenu ; aucun rappel ne lui sera envoyé.",
    );
    expect(buttons).toBeUndefined();
  });

  it("alerte échappée", () => {
    expect(alertMessage({ title: "Tri en échec", details: ["Erreur <500>"] }).text).toBe(
      "⚠️ <b>Tri en échec</b>\nErreur &lt;500&gt;\n\nÀ traiter dans Cal.com.",
    );
  });

  it("échappement HTML", () => {
    expect(escapeTelegramHtml(`<a href="x">&</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
  });
});
