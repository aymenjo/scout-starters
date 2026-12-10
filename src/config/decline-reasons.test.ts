import { describe, expect, it } from "vitest";
import type { ConsultantConfig } from "@/config/consultant";
import { declineReason, replacedCancelReason } from "./decline-reasons";

const config: ConsultantConfig = {
  name: "Camille Martin",
  title: "Fondatrice",
  email: "camille@exemple.fr",
  notificationEmail: "camille.notifications@exemple.fr",
  website: "https://exemple.fr",
  bookingUrl: "https://cal.com/exemple/appel",
  directBookingUrl: "https://cal.com/exemple/direct",
  meetingTitle: "Appel découverte",
  freeResources: [
    { title: "Guide", url: "https://exemple.fr/guide" },
    { title: "Webinaire", url: "https://exemple.fr/webinaire" },
  ],
};

/** Codes internes qui ne doivent jamais apparaître chez le prospect. */
const INTERNAL = ["budget", "start_too_far", "solo_freelancer", "company_too_large", "out_of_scope", "unclear_need"];

describe("motifs de refus transmis à Cal.com", () => {
  it("démarrage lointain → revenir quand le projet sera mûr, avec le lien de réservation", () => {
    const text = declineReason("come_back_later", config);
    expect(text).toContain("quand votre projet sera mûr");
    expect(text).toContain("https://cal.com/exemple/appel");
    expect(text).toContain("Camille Martin");
    expect(text).not.toContain("ressources gratuites");
  });

  it("autres motifs → ressources gratuites avec leurs liens", () => {
    const text = declineReason("free_resources", config);
    expect(text).toContain("ressources gratuites");
    expect(text).toContain("Guide : https://exemple.fr/guide ; Webinaire : https://exemple.fr/webinaire");
    expect(text).not.toContain("https://cal.com/exemple/appel");
  });

  it("jamais le motif interne", () => {
    for (const alternative of ["come_back_later", "free_resources"] as const) {
      const text = declineReason(alternative, config).toLowerCase();
      for (const code of INTERNAL) expect(text).not.toContain(code);
    }
  });

  it("remplacement → cite la nouvelle réservation en heure de Paris", () => {
    expect(replacedCancelReason(new Date("2026-11-17T13:30:00Z"))).toBe(
      "Remplacée par votre nouvelle réservation du mardi 17 novembre à 14 h 30 (heure de Paris).",
    );
    expect(replacedCancelReason(null)).toBe("Remplacée par votre nouvelle réservation.");
  });
});
