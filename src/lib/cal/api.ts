import { z } from "zod";
import { getEnv } from "@/lib/env";
import { log } from "@/lib/log";

/**
 * Client de l'API Cal.com v2, limité à ce dont Scout a besoin : confirmer ou
 * refuser une réservation en attente. Le mode fake journalise sans appeler.
 */

export interface ConfirmResult {
  /** Lien visio créé à la confirmation, si Cal.com le renvoie. */
  meetingUrl: string | null;
}

export interface CalApi {
  confirmBooking(uid: string): Promise<ConfirmResult>;
  declineBooking(uid: string, reason: string): Promise<void>;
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

const ConfirmResponseSchema = z
  .object({
    data: z
      .object({ meetingUrl: z.string().nullish(), location: z.string().nullish() })
      .loose()
      .nullish(),
  })
  .loose();

const isHttpUrl = (value: string | null | undefined): value is string => !!value && /^https?:\/\//i.test(value);

export interface LiveCalApiOptions {
  baseUrl: string;
  apiKey: string;
  apiVersion: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createLiveCalApi(options: LiveCalApiOptions): CalApi {
  const doFetch = options.fetch ?? fetch;

  async function post(path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await doFetch(`${options.baseUrl}${path}`, {
        method: "POST",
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
      throw new CalApiError(`Cal.com ${response.status} sur ${path.split("/").pop()} : ${text.slice(0, 300)}`, response.status);
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return {};
    }
  }

  return {
    async confirmBooking(uid) {
      const json = await post(`/bookings/${encodeURIComponent(uid)}/confirm`);
      const data = ConfirmResponseSchema.safeParse(json).data?.data;
      const meetingUrl = [data?.meetingUrl, data?.location].find(isHttpUrl) ?? null;
      return { meetingUrl };
    },
    async declineBooking(uid, reason) {
      await post(`/bookings/${encodeURIComponent(uid)}/decline`, { reason });
    },
  };
}

/** Simulation locale : aucun appel réseau, la réservation est réputée traitée. */
export function createFakeCalApi(): CalApi {
  return {
    async confirmBooking(uid) {
      log.info("cal.fake.confirm", { calUid: uid });
      return { meetingUrl: null };
    },
    async declineBooking(uid) {
      log.info("cal.fake.decline", { calUid: uid });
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
