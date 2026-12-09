import { describe, expect, it } from "vitest";
import { loadCalFixture, readCalFixture } from "../../../test/fixtures/cal";
import {
  bookingRef,
  CalPayloadError,
  parseBookingCancelled,
  parseBookingRequested,
  parseBookingRescheduled,
  parseEnvelope,
  toIngestInput,
  webhookExternalId,
} from "./payload";

type Json = Record<string, unknown>;

function withPayload(base: Json, patch: (payload: Json) => void): Json {
  const copy = structuredClone(base);
  patch(copy.payload as Json);
  return copy;
}

describe("parseBookingRequested", () => {
  it("extrait identité, champs cachés, réponses et consentement", () => {
    const request = parseBookingRequested(loadCalFixture("qualified"));
    expect(request).toMatchObject({
      uid: "fx-qualified-0001",
      rescheduleUid: null,
      status: "pending",
      icalUid: "fx-qualified-0001@Cal.com",
      eventTypeId: "1234567",
      startAt: "2027-01-12T09:00:00.000Z",
      endAt: "2027-01-12T09:30:00.000Z",
      email: "claire.moreau@example.com",
      name: "Claire Moreau",
      company: "Atelier Moreau",
      website: "https://atelier-moreau.example.com",
      role: "Dirigeante",
      consent: true,
      meetingUrl: null,
      createdAt: "2026-11-23T10:15:00.000Z",
    });
    expect(request.answers).toEqual({
      companySize: "De 10 à 50 personnes",
      budget: "De 3 000 à 10 000 € HT",
      start: "Dans les 3 mois",
      decisionMaker: "Moi",
      need: expect.stringContaining("bons de commande"),
    });
  });

  it("lit les réponses des fixtures non qualifiées", () => {
    expect(parseBookingRequested(loadCalFixture("startTooFar")).answers.start).toBe("Dans plus de 6 mois");
    expect(parseBookingRequested(loadCalFixture("budget")).answers.budget).toBe("Moins de 3 000 € HT");
  });

  it("sans champ de consentement, pas de consentement", () => {
    expect(parseBookingRequested(loadCalFixture("noConsent")).consent).toBe(false);
  });

  it("accepte une case cochée et refuse une valeur négative", () => {
    const base = loadCalFixture("qualified");
    const checked = withPayload(base, (p) => {
      (p.responses as Json).consentement = { value: true };
    });
    const refused = withPayload(base, (p) => {
      (p.responses as Json).consentement = { value: "Non" };
    });
    expect(parseBookingRequested(checked).consent).toBe(true);
    expect(parseBookingRequested(refused).consent).toBe(false);
  });

  it("site vide → null ; nom scindé ; email de l'invité à défaut des réponses", () => {
    const review = parseBookingRequested(loadCalFixture("review"));
    expect(review.website).toBeNull();

    const split = withPayload(loadCalFixture("qualified"), (p) => {
      const responses = p.responses as Json;
      responses.name = { value: { firstName: "Claire", lastName: "Moreau" } };
      delete responses.email;
    });
    const parsed = parseBookingRequested(split);
    expect(parsed.name).toBe("Claire Moreau");
    expect(parsed.email).toBe("claire.moreau@example.com");
  });

  it("lien visio : metadata.videoCallUrl, sinon videoCallData, sinon un lieu http", () => {
    const base = loadCalFixture("qualified");
    const withMetadata = withPayload(base, (p) => {
      p.metadata = { videoCallUrl: "https://meet.example.com/abc" };
    });
    const withLocation = withPayload(base, (p) => {
      p.location = "https://zoom.example.com/j/1";
    });
    expect(parseBookingRequested(withMetadata).meetingUrl).toBe("https://meet.example.com/abc");
    expect(parseBookingRequested(withLocation).meetingUrl).toBe("https://zoom.example.com/j/1");
  });

  it("rejette un payload sans uid, sans email, aux dates incohérentes ou d'un autre déclencheur", () => {
    const base = loadCalFixture("qualified");
    const cases: Json[] = [
      withPayload(base, (p) => delete p.uid),
      withPayload(base, (p) => {
        delete (p.responses as Json).email;
        p.attendees = [];
      }),
      withPayload(base, (p) => {
        p.endTime = p.startTime;
      }),
      { ...base, triggerEvent: "BOOKING_CANCELLED" },
      { nope: true },
    ];
    for (const json of cases) expect(() => parseBookingRequested(json)).toThrow(CalPayloadError);
  });
});

describe("décalages et annulations", () => {
  it("décalage à confirmer : BOOKING_REQUESTED avec la réservation d'origine, en attente", () => {
    const request = parseBookingRequested(loadCalFixture("requestedReschedule"));
    expect(request).toMatchObject({
      uid: "fx-review-0005-r1",
      rescheduleUid: "fx-review-0005",
      status: "pending",
      startAt: "2027-01-13T10:00:00.000Z",
      email: "sarah.petit@example.com",
    });
  });

  it("décalage confirmé d'office : BOOKING_RESCHEDULED, accepté", () => {
    const request = parseBookingRescheduled(loadCalFixture("rescheduled"));
    expect(request).toMatchObject({
      uid: "fx-qualified-0001-r1",
      rescheduleUid: "fx-qualified-0001",
      status: "accepted",
      startAt: "2027-01-14T13:00:00.000Z",
    });
    expect(toIngestInput(request, "2026-11-24T09:00:01.000Z")).toMatchObject({
      cal_uid: "fx-qualified-0001-r1",
      reschedule_uid: "fx-qualified-0001",
      status: "accepted",
    });
  });

  it("décalage : fromReschedule à défaut de rescheduleUid ; un décalage en attente reste en attente", () => {
    const json = withPayload(loadCalFixture("rescheduled"), (p) => {
      p.fromReschedule = p.rescheduleUid;
      delete p.rescheduleUid;
      p.status = "PENDING";
    });
    expect(parseBookingRescheduled(json)).toMatchObject({ rescheduleUid: "fx-qualified-0001", status: "pending" });
  });

  it("BOOKING_RESCHEDULED sans réservation d'origine → rejeté", () => {
    const json = withPayload(loadCalFixture("rescheduled"), (p) => delete p.rescheduleUid);
    expect(() => parseBookingRescheduled(json)).toThrow(/rescheduleUid/);
  });

  it("annulation : uid de la réservation", () => {
    expect(parseBookingCancelled(loadCalFixture("cancelled"))).toEqual({ uid: "fx-qualified-0001" });
    expect(() => parseBookingCancelled(loadCalFixture("qualified"))).toThrow(CalPayloadError);
    expect(() => parseBookingCancelled({ triggerEvent: "BOOKING_CANCELLED", payload: {} })).toThrow(/uid/);
  });
});

describe("toIngestInput", () => {
  it("date le consentement à la création du webhook", () => {
    const input = toIngestInput(parseBookingRequested(loadCalFixture("qualified")), "2026-11-23T10:15:02.000Z");
    expect(input).toMatchObject({
      source: "booking",
      cal_uid: "fx-qualified-0001",
      ical_uid: "fx-qualified-0001@Cal.com",
      consent_at: "2026-11-23T10:15:00.000Z",
      received_at: "2026-11-23T10:15:02.000Z",
      start_at: "2027-01-12T09:00:00.000Z",
      reschedule_uid: null,
      status: "pending",
    });
  });

  it("sans consentement, consent_at est nul", () => {
    const input = toIngestInput(parseBookingRequested(loadCalFixture("noConsent")), "2026-11-23T10:15:02.000Z");
    expect(input.consent_at).toBeNull();
  });
});

describe("enveloppe et clé de dédoublonnage", () => {
  it("clé <TRIGGER>:<uid>", () => {
    const raw = readCalFixture("qualified");
    const envelope = parseEnvelope(JSON.parse(raw));
    expect(envelope?.triggerEvent).toBe("BOOKING_REQUESTED");
    expect(bookingRef(envelope?.payload)).toEqual({ uid: "fx-qualified-0001", eventTypeId: "1234567" });
    expect(webhookExternalId("BOOKING_REQUESTED", envelope?.payload, raw)).toBe("BOOKING_REQUESTED:fx-qualified-0001");
  });

  it("sans uid, empreinte stable du corps brut", () => {
    const raw = JSON.stringify({ triggerEvent: "FORM_SUBMITTED", payload: { responses: {} } });
    const a = webhookExternalId("FORM_SUBMITTED", { responses: {} }, raw);
    expect(a).toMatch(/^FORM_SUBMITTED:sha256-[0-9a-f]{64}$/);
    expect(webhookExternalId("FORM_SUBMITTED", { responses: {} }, raw)).toBe(a);
  });
});
