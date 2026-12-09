import { describe, expect, it, vi } from "vitest";
import { CalApiError, createFakeCalApi, createLiveCalApi, toBookingStatus } from "./api";

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
}

const options = { baseUrl: "https://api.cal.example/v2", apiKey: "cal_test", apiVersion: "2026-02-25" };

describe("API Cal.com v2", () => {
  it("confirme avec la clé et la version d'API, et renvoie le lien visio", async () => {
    const fetch = fakeFetch(200, { status: "success", data: { uid: "u 1", meetingUrl: "https://meet.example/x" } });
    const api = createLiveCalApi({ ...options, fetch });

    await expect(api.confirmBooking("u 1")).resolves.toEqual({ meetingUrl: "https://meet.example/x" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.cal.example/v2/bookings/u%201/confirm");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer cal_test", "cal-api-version": "2026-02-25" });
    expect(init.body).toBeUndefined();
  });

  it("à défaut de meetingUrl, prend un lieu http ; sinon null", async () => {
    const withLocation = createLiveCalApi({ ...options, fetch: fakeFetch(200, { data: { location: "https://zoom.example/j" } }) });
    const withoutUrl = createLiveCalApi({ ...options, fetch: fakeFetch(200, { data: { location: "integrations:daily" } }) });
    expect(await withLocation.confirmBooking("u")).toEqual({ meetingUrl: "https://zoom.example/j" });
    expect(await withoutUrl.confirmBooking("u")).toEqual({ meetingUrl: null });
  });

  it("refuse avec un motif en JSON", async () => {
    const fetch = fakeFetch(200, { status: "success" });
    await createLiveCalApi({ ...options, fetch }).declineBooking("u", "Motif");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.cal.example/v2/bookings/u/decline");
    expect(init.body).toBe(JSON.stringify({ reason: "Motif" }));
    expect(init.headers).toMatchObject({ "Content-Type": "application/json" });
  });

  it("classe les erreurs : 4xx définitive, 429 et 5xx à réessayer", async () => {
    const failing = (status: number) => createLiveCalApi({ ...options, fetch: fakeFetch(status, "nope") });
    const error400 = await failing(400).confirmBooking("u").catch((e: unknown) => e);
    const error429 = await failing(429).confirmBooking("u").catch((e: unknown) => e);
    const error503 = await failing(503).declineBooking("u", "x").catch((e: unknown) => e);
    expect(error400).toBeInstanceOf(CalApiError);
    expect((error400 as CalApiError).retryable).toBe(false);
    expect((error429 as CalApiError).retryable).toBe(true);
    expect((error503 as CalApiError).retryable).toBe(true);
  });

  it("erreur réseau → à réessayer", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const error = await createLiveCalApi({ ...options, fetch }).confirmBooking("u").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CalApiError);
    expect((error as CalApiError).retryable).toBe(true);
  });

  it("annule avec un motif (cancellationReason)", async () => {
    const fetch = fakeFetch(200, { status: "success", data: { status: "cancelled" } });
    await createLiveCalApi({ ...options, fetch }).cancelBooking("u", "Remplacée");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.cal.example/v2/bookings/u/cancel");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ cancellationReason: "Remplacée" }));
  });

  it("relit une réservation : statut et lien visio", async () => {
    const fetch = fakeFetch(200, {
      status: "success",
      data: { uid: "u", status: "accepted", start: "2027-01-12T09:00:00Z", meetingUrl: "https://app.cal.com/video/u" },
    });
    const booking = await createLiveCalApi({ ...options, fetch }).getBooking("u");
    expect(booking).toEqual({ uid: "u", status: "accepted", startAt: "2027-01-12T09:00:00Z", meetingUrl: "https://app.cal.com/video/u" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.cal.example/v2/bookings/u");
    expect(init.method).toBe("GET");
    expect(init.headers).toMatchObject({ "cal-api-version": "2026-02-25" });
  });

  it("relecture : statut inconnu → erreur définitive", async () => {
    const api = createLiveCalApi({ ...options, fetch: fakeFetch(200, { data: { uid: "u", status: "bizarre" } }) });
    const error = await api.getBooking("u").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CalApiError);
    expect((error as CalApiError).retryable).toBe(false);
  });

  it("statuts Cal.com ramenés à ceux de Scout, quelle que soit la casse", () => {
    expect(toBookingStatus("ACCEPTED")).toBe("accepted");
    expect(toBookingStatus("pending")).toBe("pending");
    expect(toBookingStatus("REJECTED")).toBe("rejected");
    expect(toBookingStatus("cancelled")).toBe("cancelled");
    expect(toBookingStatus("autre")).toBeNull();
  });

  it("simulation locale : la relecture reflète les actions de Scout", async () => {
    const api = createFakeCalApi();
    expect((await api.getBooking("u")).status).toBe("pending");
    await api.confirmBooking("u");
    expect(await api.getBooking("u")).toMatchObject({ status: "accepted", meetingUrl: "https://app.cal.com/video/u" });
  });
});
