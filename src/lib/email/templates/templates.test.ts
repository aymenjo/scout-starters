import { describe, expect, it } from "vitest";
import type { ConsultantConfig } from "@/config/consultant";
import { renderEmail } from "@/lib/email/layout";
import type { RenderContext } from "@/lib/email/types";
import { bookingConfirmedAttachments, bookingConfirmedEmail } from "./booking-confirmed";
import { bookingDeclinedEmail } from "./booking-declined";

const consultant: ConsultantConfig = {
  name: "Camille Martin",
  title: "Fondatrice, Agence Exemple",
  email: "camille@exemple.fr",
  website: "https://exemple.fr",
  bookingUrl: "https://cal.com/exemple/appel",
  meetingTitle: "Appel découverte",
  freeResources: [
    { title: "Guide de l'automatisation", url: "https://exemple.fr/guide", description: "pour démarrer seul" },
    { title: "Webinaire IA", url: "https://exemple.fr/webinaire" },
  ],
};

const ctx: RenderContext = {
  prospect: { name: "Jean <b>Dupont</b>", email: "jean@client.fr" },
  consultant,
  issuedAt: new Date("2026-11-10T09:00:00Z"),
};
const unsubscribeUrl = "https://scout.exemple.fr/api/desinscription?t=abc.def";

const winter = {
  startAt: new Date("2026-11-17T13:30:00Z"),
  endAt: new Date("2026-11-17T14:00:00Z"),
  meetingUrl: "https://app.cal.com/video/xyz",
  icalUid: "xyz@Cal.com",
};

describe("gabarit commun", () => {
  const rendered = renderEmail(bookingConfirmedEmail(winter, ctx), { consultant, unsubscribeUrl });

  it("contient le lien « Ne plus être contacté » en HTML et en texte", () => {
    expect(rendered.html).toContain(`href="${unsubscribeUrl}"`);
    expect(rendered.html).toContain("Ne plus être contacté");
    expect(rendered.text).toContain(`Ne plus être contacté : ${unsubscribeUrl}`);
  });

  it("échappe les données du prospect", () => {
    expect(rendered.html).toContain("Bonjour Jean &lt;b&gt;Dupont&lt;/b&gt;,");
    expect(rendered.html).not.toContain("<b>Dupont</b>");
  });

  it("signe du nom du consultant", () => {
    expect(rendered.text).toContain("Bien à vous,\nCamille Martin\nFondatrice, Agence Exemple");
  });
});

describe("confirmation", () => {
  it("affiche l'heure de Paris en hiver (UTC+1)", () => {
    const message = bookingConfirmedEmail(winter, ctx);
    expect(message.subject).toBe("Votre appel découverte du mardi 17 novembre est confirmé");
    const { text } = renderEmail(message, { consultant, unsubscribeUrl });
    expect(text).toContain("Date : mardi 17 novembre à 14 h 30 (heure de Paris)");
    expect(text).toContain("Durée : 30 minutes");
    expect(text).toContain("Visio : https://app.cal.com/video/xyz");
  });

  it("affiche l'heure de Paris en été (UTC+2)", () => {
    const summer = { ...winter, startAt: new Date("2026-07-07T07:00:00Z"), endAt: new Date("2026-07-07T07:45:00Z") };
    const { text } = renderEmail(bookingConfirmedEmail(summer, ctx), { consultant, unsubscribeUrl });
    expect(text).toContain("Date : mardi 7 juillet à 9 h (heure de Paris)");
  });

  it("n'a pas de lien « je décale » en phase 1", () => {
    const { text } = renderEmail(bookingConfirmedEmail(winter, ctx), { consultant, unsubscribeUrl });
    expect(text.toLowerCase()).not.toContain("décale");
  });

  it("joint une invitation .ics avec l'iCalUID", () => {
    const [ics] = bookingConfirmedAttachments(winter, ctx);
    expect(ics?.filename).toBe("invitation.ics");
    expect(ics?.contentType).toContain("method=REQUEST");
    expect(ics?.content).toContain("UID:xyz@Cal.com");
    expect(ics?.content).toContain("ORGANIZER;CN=\"Camille Martin\":mailto:camille@exemple.fr");
  });

  it("n'affiche pas un lien visio dangereux", () => {
    const message = bookingConfirmedEmail({ ...winter, meetingUrl: "javascript:alert(1)" }, ctx);
    const { html } = renderEmail(message, { consultant, unsubscribeUrl });
    expect(html).not.toContain("javascript:");
  });
});

describe("refus", () => {
  it("invite à revenir quand le projet sera mûr (démarrage lointain)", () => {
    const { text } = renderEmail(
      bookingDeclinedEmail({ alternative: "come_back_later", startAt: winter.startAt }, ctx),
      { consultant, unsubscribeUrl },
    );
    expect(text).toContain("Revenez vers moi quand le projet sera mûr");
    expect(text).toContain("https://cal.com/exemple/appel");
    expect(text).toContain("Le créneau du mardi 17 novembre à 14 h 30 est donc libéré.");
  });

  it("propose les ressources gratuites sinon", () => {
    const { text, html } = renderEmail(
      bookingDeclinedEmail({ alternative: "free_resources", startAt: winter.startAt }, ctx),
      { consultant, unsubscribeUrl },
    );
    expect(text).toContain("- Guide de l'automatisation (https://exemple.fr/guide) : pour démarrer seul");
    expect(text).toContain("- Webinaire IA (https://exemple.fr/webinaire)");
    expect(html).toContain('href="https://exemple.fr/guide"');
    expect(text).not.toContain("Revenez vers moi");
  });
});
