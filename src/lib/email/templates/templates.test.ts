import { describe, expect, it } from "vitest";
import type { ConsultantConfig } from "@/config/consultant";
import { renderEmail } from "@/lib/email/layout";
import type { RenderContext } from "@/lib/email/types";
import { bookingDeclinedEmail } from "./booking-declined";
import { reminderDayBeforeEmail, reminderHourBeforeEmail } from "./reminders";
import { reviewPendingEmail } from "./review-pending";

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

const winter = { startAt: new Date("2026-11-17T13:30:00Z") };

describe("gabarit commun", () => {
  const rendered = renderEmail(bookingDeclinedEmail({ alternative: "free_resources", startAt: winter.startAt }, ctx), {
    consultant,
    unsubscribeUrl,
  });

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

describe("attente d'un avis", () => {
  it("annonce l'heure limite de réponse, sans évoquer le doute", () => {
    const message = reviewPendingEmail(
      { startAt: new Date("2026-11-17T13:30:00Z"), dueAt: new Date("2026-11-16T09:00:00Z") },
      ctx,
    );
    expect(message.subject).toBe("Votre demande d'appel découverte : réponse d'ici le lundi 16 novembre");
    const { text } = renderEmail(message, { consultant, unsubscribeUrl });
    expect(text).toContain("pour le mardi 17 novembre à 14 h 30");
    expect(text).toContain("vous aurez ma réponse au plus tard le lundi 16 novembre à 10 h (heure de Paris)");
    expect(text.toLowerCase()).not.toContain("doute");
  });
});

describe("rappels", () => {
  const reminder = { startAt: new Date("2026-11-17T13:30:00Z"), calUid: "abc 123" };

  it("la veille : date, liens natifs Cal.com « je décale » et « j'annule »", () => {
    const message = reminderDayBeforeEmail(reminder, ctx);
    expect(message.subject).toBe("Rappel : Appel découverte le mardi 17 novembre à 14 h 30");
    const { text, html } = renderEmail(message, { consultant, unsubscribeUrl });
    expect(text).toContain("nous avons rendez-vous le mardi 17 novembre à 14 h 30 (heure de Paris)");
    expect(text).toContain("décaler le rendez-vous (https://cal.com/reschedule/abc%20123)");
    expect(text).toContain("l'annuler (https://cal.com/booking/abc%20123?cancel=true)");
    expect(html).toContain('href="https://cal.com/reschedule/abc%20123"');
  });

  it("une heure avant : bouton vers l'appel", () => {
    const message = reminderHourBeforeEmail({ ...reminder, meetingUrl: "https://app.cal.com/video/xyz" }, ctx);
    expect(message.subject).toBe("Appel découverte à 14 h 30 : le lien de l'appel");
    const { text, html } = renderEmail(message, { consultant, unsubscribeUrl });
    expect(text).toContain("Rejoindre l'appel : https://app.cal.com/video/xyz");
    expect(text.match(/app\.cal\.com\/video\/xyz/g)).toHaveLength(1);
    expect(html).toContain('href="https://app.cal.com/video/xyz"');
  });

  it("une heure avant, sans lien (ou lien dangereux) : renvoi à l'invitation Cal.com", () => {
    for (const meetingUrl of [null, "javascript:alert(1)"]) {
      const { text, html } = renderEmail(reminderHourBeforeEmail({ ...reminder, meetingUrl }, ctx), { consultant, unsubscribeUrl });
      expect(text).toContain("Le lien de l'appel figure dans l'invitation envoyée par Cal.com.");
      expect(html).not.toContain("javascript:");
    }
  });
});
