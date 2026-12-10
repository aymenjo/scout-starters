import { describe, expect, it } from "vitest";
import { buildIcs, escapeText, foldLine, formatUtc } from "./ics";

const invite = {
  uid: "abc123@Cal.com",
  sequence: 0,
  stamp: new Date("2026-11-10T09:00:00.123Z"),
  start: new Date("2026-11-17T13:30:00Z"),
  end: new Date("2026-11-17T14:00:00Z"),
  summary: "Appel découverte, Camille Martin",
  description: "Lien visio : https://meet.example.com/abc\nÀ bientôt; merci",
  location: "https://meet.example.com/abc",
  url: "https://meet.example.com/abc",
  organizer: { name: 'Camille "CM" Martin', email: "camille@exemple.fr" },
  attendee: { name: "Jean Dupont", email: "jean@client.fr" },
};

describe("invitation .ics", () => {
  const ics = buildIcs(invite);

  it("utilise CRLF et se termine par CRLF", () => {
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("contient METHOD:REQUEST, l'UID, SEQUENCE 0 et les horaires en UTC", () => {
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("METHOD:REQUEST\r\n");
    expect(unfolded).toContain("UID:abc123@Cal.com\r\n");
    expect(unfolded).toContain("SEQUENCE:0\r\n");
    expect(unfolded).toContain("DTSTAMP:20261110T090000Z\r\n");
    expect(unfolded).toContain("DTSTART:20261117T133000Z\r\n");
    expect(unfolded).toContain("DTEND:20261117T140000Z\r\n");
  });

  it("nomme l'organisateur (sans guillemets internes) et le participant", () => {
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain('ORGANIZER;CN="Camille CM Martin":mailto:camille@exemple.fr');
    expect(unfolded).toContain('ATTENDEE;CN="Jean Dupont";ROLE=REQ-PARTICIPANT');
  });

  it("échappe le texte", () => {
    expect(escapeText("a,b;c\\d\ne")).toBe("a\\,b\;c\\\\d\\ne");
    expect(ics.replace(/\r\n /g, "")).toContain("DESCRIPTION:Lien visio : https://meet.example.com/abc\\nÀ bientôt\; merci");
  });

  it("plie les lignes à 75 octets sans couper les caractères multi-octets", () => {
    for (const line of buildIcs({ ...invite, description: "é".repeat(200) }).split("\r\n")) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
      expect(line).not.toContain("�");
    }
    const folded = foldLine("x".repeat(160));
    expect(folded.split("\r\n ").join("")).toBe("x".repeat(160));
    expect(folded.split("\r\n").map((l) => l.length)).toEqual([75, 75, 12]);
  });

  it("formate les dates UTC", () => {
    expect(formatUtc(new Date("2026-07-07T07:05:09Z"))).toBe("20260707T070509Z");
  });
});
