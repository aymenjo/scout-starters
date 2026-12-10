import { z } from "zod";
import type { BookingStatus } from "@/lib/domain/types";
import { getEnv } from "@/lib/env";
import { log } from "@/lib/log";

/**
 * Client de l'API Cal.com v2, limité à ce dont Scout a besoin : confirmer,
 * refuser ou annuler une réservation, et la relire. Le mode fake journalise
 * sans appeler.
 */

export interface ConfirmResult {
  /** Lien visio créé à la confirmation, si Cal.com le renvoie. */
  meetingUrl: string | null;
}

/** Réservation telle que la voit Cal.com. */
export interface CalBooking {
  uid: string;
  status: BookingStatus;
  /** ISO 8601 */
  startAt: string | null;
  meetingUrl: string | null;
}

export interface CalApi {
  confirmBooking(uid: string): Promise<ConfirmResult>;
  declineBooking(uid: string, reason: string): Promise<void>;
  cancelBooking(uid: string, reason: string): Promise<void>;
  getBooking(uid: string): Promise<CalBooking>;
}

export class CalApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "CalApiError";
  }

  /** Erreur réseau, 408, 429 ou 5xx : un nouvel essai a des chances d'aboutir. */
  get retryable(): boolean {
    return this.status === null || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

const isHttpUrl = (value: string | null | undefined): value is string => !!value && /^https?:\/\//i.test(value);

const BookingDataSchema = z
  .object({
    uid: z.string().nullish(),
    status: z.string().nullish(),
    start: z.string().nullish(),
    meetingUrl: z.string().nullish(),
    location: z.string().nullish(),
  })
  .loose();

const BookingResponseSchema = z.object({ data: z.union([BookingDataSchema, z.array(BookingDataSchema)]).nullish() }).loose();

/** Statut Cal.com (`accepted`, `ACCEPTED`…) ramené à celui de Scout ; null si inconnu. */
export function toBookingStatus(value: string | null | undefined): BookingStatus | null {
  switch (value?.trim().toLowerCase()) {
    case "accepted":
      return "accepted";
    case "pending":
    case "awaiting_host":
      return "pending";
    case "rejected":
      return "rejected";
    case "cancelled":
    case "canceled":
      return "cancelled";
    default:
      return null;
  }
}

function meetingUrlOf(data: z.infer<typeof BookingDataSchema> | null | undefined): string | null {
  return [data?.meetingUrl, data?.location].find(isHttpUrl) ?? null;
}

export interface LiveCalApiOptions {
  baseUrl: string;
  apiKey: string;
  apiVersion: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createLiveCalApi(options: LiveCalApiOptions): CalApi {
  const doFetch = options.fetch ?? fetch;

  async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await doFetch(`${options.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          "cal-api-version": options.apiVersion,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      });
    } catch (error) {
      throw new CalApiError(`Cal.com injoignable (${error instanceof Error ? error.name : "erreur"})`, null);
    }
    const text = await response.text();
    if (!response.ok) {
      // Le corps peut contenir des données personnelles : on n'en garde qu'un extrait.
      const action = path.split("/").pop();
      throw new CalApiError(`Cal.com ${response.status} sur ${method} ${action} : ${text.slice(0, 300)}`, response.status);
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return {};
    }
  }

  const bookingPath = (uid: string) => `/bookings/${encodeURIComponent(uid)}`;

  return {
    async confirmBooking(uid) {
      const json = await call("POST", `${bookingPath(uid)}/confirm`);
      const data = BookingResponseSchema.safeParse(json).data?.data;
      return { meetingUrl: Array.isArray(data) ? null : meetingUrlOf(data) };
    },
    async declineBooking(uid, reason) {
      await call("POST", `${bookingPath(uid)}/decline`, { reason });
    },
    async cancelBooking(uid, reason) {
      await call("POST", `${bookingPath(uid)}/cancel`, { cancellationReason: reason });
    },
    async getBooking(uid) {
      const json = await call("GET", bookingPath(uid));
      const raw = BookingResponseSchema.safeParse(json).data?.data;
      const data = Array.isArray(raw) ? (raw.find((item) => item.uid === uid) ?? raw[0]) : raw;
      const status = toBookingStatus(data?.status);
      if (!data || !status) throw new CalApiError(`Cal.com : réservation illisible (statut ${data?.status ?? "absent"})`, 422);
      return { uid, status, startAt: data.start ?? null, meetingUrl: meetingUrlOf(data) };
    },
  };
}

/**
 * Simulation locale : aucun appel réseau. Les réservations sont réputées
 * en attente jusqu'à ce que Scout agisse ; le lien visio est celui de Cal
 * Video, pour voir le rappel du jour complet en local.
 */
export function createFakeCalApi(): CalApi {
  const statuses = new Map<string, BookingStatus>();
  const fakeMeetingUrl = (uid: string) => `https://app.cal.com/video/${encodeURIComponent(uid)}`;
  return {
    async confirmBooking(uid) {
      statuses.set(uid, "accepted");
      log.info("cal.fake.confirm", { calUid: uid });
      return { meetingUrl: null };
    },
    async declineBooking(uid, reason) {
      statuses.set(uid, "rejected");
      log.info("cal.fake.decline", { calUid: uid, reason });
    },
    async cancelBooking(uid, reason) {
      statuses.set(uid, "cancelled");
      log.info("cal.fake.cancel", { calUid: uid, reason });
    },
    async getBooking(uid) {
      const status = statuses.get(uid) ?? "pending";
      log.info("cal.fake.get", { calUid: uid, status });
      return { uid, status, startAt: null, meetingUrl: fakeMeetingUrl(uid) };
    },
  };
}

let api: CalApi | undefined;

export function getCalApi(): CalApi {
  if (!api) {
    const env = getEnv();
    api =
      env.CAL_API_MODE === "live"
        ? createLiveCalApi({
            baseUrl: env.CAL_API_BASE_URL,
            apiKey: env.CAL_API_KEY as string,
            apiVersion: env.CAL_API_VERSION,
          })
        : createFakeCalApi();
  }
  return api;
}
