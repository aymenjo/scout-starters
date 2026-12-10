import { describe, expect, it } from "vitest";
import { directBookingLink, rescueEmail, rescueMailto } from "@/config/rescue";
import { testConsultant } from "../../../test/support/fakes";
import { computeRecap, type RecapData, type RecapInquiry } from "./stats";

const FROM = new Date("2026-11-30T00:00:00Z");
const TO = new Date("2026-12-07T00:00:00Z");
let n = 0;

type InquiryPatch = Partial<Omit<RecapInquiry, "prospect">> & { prospect?: Partial<RecapInquiry["prospect"]> };

function inquiry(patch: InquiryPatch = {}): RecapInquiry {
  n += 1;
  const receivedAt = patch.receivedAt ?? `2026-12-0${(n % 5) + 1}T10:00:00.000Z`;
  return {
    id: `inq-${n}`,
    source: "booking",
    status: "qualified",
    decidedBy: "scout",
    decidedAt: receivedAt,
    reasonCode: null,
    reason: null,
    verdictSentAt: null,
    ...patch,
    receivedAt,
    prospect: {
      name: `Prospect ${n}`,
      email: `p${n}@example.com`,
      company: null,
      unsubscribedAt: null,
      lastReceivedAt: receivedAt,
      ...patch.prospect,
    },
  };
}

const data = (patch: Partial<RecapData>): RecapData => ({ inquiries: [], reviewsRequested: 0, meetings: [], ...patch });
const recap = (patch: Partial<RecapData>) => computeRecap(data(patch), { from: FROM, to: TO }, testConsultant);

describe("récap : chiffres", () => {
  it("semaine vide → tout à zéro, liste vide, délai inconnu", () => {
    expect(recap({})).toEqual({
      from: FROM.toISOString(),
      to: TO.toISOString(),
      requests: { total: 0, rescued: 0 },
      qualified: 0,
      screenedOut: { total: 0, byAuthor: {} },
      reviewsRequested: 0,
      attendance: { absent: 0, relevant: 0, not_relevant: 0, unknown: 0 },
      verdictDelay: { count: 0, medianMs: null, under5MinShare: null },
      list: [],
    });
  });

  it("demandes dont repêchées, qualifiés (même remplacés ensuite), écartés par auteur, avis, présence", () => {
    const r = recap({
      inquiries: [
        inquiry({ source: "direct_link", decidedBy: "consultant" }),
        inquiry({ status: "replaced" }),
        inquiry({ status: "replaced", decidedAt: null, decidedBy: null }),
        inquiry({ status: "screened_out", decidedBy: "rule", source: "routing_form" }),
        inquiry({ status: "not_qualified", decidedBy: "rule" }),
        inquiry({ status: "not_qualified", decidedBy: "scout" }),
        inquiry({ status: "not_qualified", decidedBy: "consultant" }),
        inquiry({ status: "in_review", decidedBy: null, decidedAt: null }),
      ],
      reviewsRequested: 2,
      meetings: [{ attendance: "absent" }, { attendance: "relevant" }, { attendance: "relevant" }, { attendance: null }],
    });
    expect(r.requests).toEqual({ total: 8, rescued: 1 });
    expect(r.qualified).toBe(2);
    expect(r.screenedOut).toEqual({ total: 4, byAuthor: { rule: 2, scout: 1, consultant: 1 } });
    expect(r.reviewsRequested).toBe(2);
    expect(r.attendance).toEqual({ absent: 1, relevant: 2, not_relevant: 0, unknown: 1 });
  });

  it("délai de verdict : médiane et part sous 5 min, hors doute (règle et Scout seulement)", () => {
    const at = (minutes: number) => new Date(Date.parse("2026-12-01T10:00:00Z") + minutes * 60_000).toISOString();
    const r = recap({
      inquiries: [
        inquiry({ receivedAt: at(0), verdictSentAt: at(1), decidedBy: "rule" }),
        inquiry({ receivedAt: at(0), verdictSentAt: at(3), decidedBy: "scout" }),
        inquiry({ receivedAt: at(0), verdictSentAt: at(10), decidedBy: "scout" }),
        inquiry({ receivedAt: at(0), verdictSentAt: at(600), decidedBy: "consultant" }),
        inquiry({ receivedAt: at(0), verdictSentAt: null, decidedBy: "scout" }),
      ],
    });
    expect(r.verdictDelay).toEqual({ count: 3, medianMs: 3 * 60_000, under5MinShare: 2 / 3 });
  });
});

describe("récap : liste des écartés", () => {
  it("écartés par la règle ou Scout ; pas les refus du consultant, les désinscrits ni les prospects revenus", () => {
    const listed = inquiry({
      status: "screened_out",
      decidedBy: "rule",
      reasonCode: "budget_below_minimum",
      reason: `Cas évident : Budget « Moins de 3 000 € HT ». ${"x".repeat(300)}`,
      prospect: { name: "Nadia Faure", email: "nadia.faure@example.com", company: "Atelier Faure" },
    });
    const r = recap({
      inquiries: [
        listed,
        inquiry({ status: "not_qualified", decidedBy: "consultant" }),
        inquiry({ status: "not_qualified", decidedBy: "scout", prospect: { unsubscribedAt: "2026-12-02T00:00:00Z" } }),
        inquiry({ status: "not_qualified", decidedBy: "scout", prospect: { lastReceivedAt: "2026-12-10T00:00:00Z" } }),
        inquiry({ status: "qualified" }),
      ],
    });
    expect(r.list).toHaveLength(1);
    const [entry] = r.list;
    expect(entry).toMatchObject({
      name: "Nadia Faure",
      email: "nadia.faure@example.com",
      company: "Atelier Faure",
      reasonCode: "budget_below_minimum",
      decidedBy: "rule",
      directLink: "https://cal.com/exemple/direct?name=Nadia+Faure&email=nadia.faure%40example.com",
    });
    expect(entry?.excerpt?.length).toBeLessThanOrEqual(180);
    expect(entry?.excerpt?.endsWith("…")).toBe(true);
    expect(entry?.mailto.startsWith("mailto:nadia.faure@example.com?subject=")).toBe(true);
  });
});

describe("Repêcher", () => {
  const target = { name: "Nadia Faure", email: "nadia.faure@example.com" };

  it("email au vouvoiement, signé du consultant, avec le lien direct pré-rempli", () => {
    const { subject, body } = rescueEmail(testConsultant, target);
    expect(subject).toBe("Votre demande d'appel découverte");
    expect(body).toMatch(/^Bonjour Nadia Faure,\n/);
    expect(body).toContain("vous pouvez réserver directement un créneau");
    expect(body).toContain(directBookingLink(testConsultant, target));
    expect(body.endsWith(`${testConsultant.name}\n${testConsultant.title}`)).toBe(true);
  });

  it("mailto : objet et corps encodés, relus à l'identique", () => {
    const url = new URL(rescueMailto(testConsultant, target));
    expect(url.protocol).toBe("mailto:");
    expect(url.pathname).toBe("nadia.faure@example.com");
    const params = new URLSearchParams(url.search.replace(/\+/g, "%2B"));
    expect(params.get("subject")).toBe(rescueEmail(testConsultant, target).subject);
    expect(params.get("body")).toBe(rescueEmail(testConsultant, target).body);
  });

  it("sans nom → lien avec l'email seul, « Bonjour, »", () => {
    expect(directBookingLink(testConsultant, { name: null, email: "a@b.fr" })).toBe("https://cal.com/exemple/direct?email=a%40b.fr");
    expect(rescueEmail(testConsultant, { name: " ", email: "a@b.fr" }).body).toMatch(/^Bonjour,\n/);
  });
});
