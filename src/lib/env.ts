import { z } from "zod";
import { DEFAULT_REVIEW_TIMINGS, MINUTE_MS, type ReviewTimings } from "@/lib/domain/schedule";

/** Valeurs de dev de Telegram en mode fake (jamais en prod, où le mode fake est refusé). */
export const DEV_TELEGRAM_WEBHOOK_SECRET = "scout-dev-telegram-secret";
export const DEV_TELEGRAM_CHAT_ID = "1000";

/** Liste séparée par des virgules (ex. CAL_EVENT_TYPE_IDS=123,456). */
const commaList = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );

/** Chaîne vide traitée comme absente (pratique avec les fichiers .env). */
const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() !== "" ? value : undefined));

/** Nombre de minutes, vide = absent. */
const optionalMinutes = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.coerce.number().positive().optional(),
);

const EnvSchema = z
  .object({
    VERCEL_ENV: z.enum(["production", "preview", "development"]).optional(),
    /** URL publique de Scout, sans slash final (liens de désinscription). */
    APP_URL: z.url().transform((url) => url.replace(/\/+$/, "")),

    SUPABASE_URL: z.url(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

    /** Secret HMAC des jetons d'action (désinscription…). */
    TOKEN_SECRET: z.string().min(32, "au moins 32 caractères"),

    CAL_WEBHOOK_SECRET: z.string().min(1),
    CAL_API_MODE: z.enum(["live", "fake"]).default("live"),
    CAL_API_KEY: optionalString,
    CAL_API_BASE_URL: z
      .url()
      .default("https://api.cal.com/v2")
      .transform((url) => url.replace(/\/+$/, "")),
    CAL_API_VERSION: z.string().min(1).default("2026-02-25"),
    /** Event types triés par Scout ; les autres sont ignorés. Obligatoire en prod. */
    CAL_EVENT_TYPE_IDS: commaList,
    /**
     * Event caché « Rendez-vous direct » (lien « Repêcher ») : confirmé sans
     * analyse. Toujours accepté par le webhook. Obligatoire en prod.
     */
    CAL_DIRECT_EVENT_TYPE_ID: optionalString,
    /** Formulaire de routage écouté ; s'il est défini, les soumissions des autres formulaires sont ignorées. */
    CAL_ROUTING_FORM_ID: optionalString,

    ANALYZER_MODE: z.enum(["live", "fake"]).default("live"),
    ANTHROPIC_API_KEY: optionalString,
    ANTHROPIC_MODEL: z.string().min(1).default("claude-opus-5-5"),
    /** Fiche avant l'appel : live (Claude et lecture du site) ou fake. Par défaut, comme ANALYZER_MODE. */
    BRIEF_MODE: z.enum(["live", "fake"]).optional(),

    EMAIL_TRANSPORT: z.enum(["resend", "smtp"]).default("resend"),
    /** Expéditeur, ex. « Prénom Nom <contact@domaine.fr> ». */
    EMAIL_FROM: z.string().min(3),
    RESEND_API_KEY: optionalString,
    SMTP_HOST: z.string().min(1).default("127.0.0.1"),
    SMTP_PORT: z.coerce.number().int().positive().default(54325),

    /** live : vrai bot ; fake : messages journalisés, clics simulés par `npm run replay:telegram`. */
    TELEGRAM_MODE: z.enum(["live", "fake"]).default("live"),
    TELEGRAM_BOT_TOKEN: optionalString,
    /** Discussion du consultant : seuls ses clics sont acceptés. */
    TELEGRAM_CHAT_ID: optionalString.refine((value) => value === undefined || /^-?\d+$/.test(value), "identifiant numérique attendu"),
    /** Secret envoyé par Telegram dans X-Telegram-Bot-Api-Secret-Token (1 à 256 caractères A-Z, a-z, 0-9, _ et -). */
    TELEGRAM_WEBHOOK_SECRET: optionalString.refine(
      (value) => value === undefined || /^[A-Za-z0-9_-]{1,256}$/.test(value),
      "1 à 256 caractères parmi A-Z, a-z, 0-9, _ et -",
    ),

    /** Durées du doute raccourcies pour les essais en local. Refusées en prod. */
    REVIEW_RELAUNCH_MINUTES: optionalMinutes,
    REVIEW_TIMEOUT_MINUTES: optionalMinutes,
  })
  .superRefine((env, ctx) => {
    const requireKey = (key: keyof typeof env, reason: string) => {
      if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: `obligatoire ${reason}` });
    };
    const forbid = (key: keyof typeof env, expected: string) =>
      ctx.addIssue({ code: "custom", path: [key], message: `doit valoir « ${expected} » en production` });

    const briefMode = env.BRIEF_MODE ?? env.ANALYZER_MODE;
    if (env.CAL_API_MODE === "live") requireKey("CAL_API_KEY", "quand CAL_API_MODE=live");
    if (env.ANALYZER_MODE === "live") requireKey("ANTHROPIC_API_KEY", "quand ANALYZER_MODE=live");
    else if (briefMode === "live") requireKey("ANTHROPIC_API_KEY", "quand BRIEF_MODE=live");
    if (env.EMAIL_TRANSPORT === "resend") requireKey("RESEND_API_KEY", "quand EMAIL_TRANSPORT=resend");
    if (env.TELEGRAM_MODE === "live") {
      requireKey("TELEGRAM_BOT_TOKEN", "quand TELEGRAM_MODE=live");
      requireKey("TELEGRAM_CHAT_ID", "quand TELEGRAM_MODE=live");
      requireKey("TELEGRAM_WEBHOOK_SECRET", "quand TELEGRAM_MODE=live");
    }

    if (env.VERCEL_ENV === "production") {
      if (env.CAL_API_MODE !== "live") forbid("CAL_API_MODE", "live");
      if (env.ANALYZER_MODE !== "live") forbid("ANALYZER_MODE", "live");
      if (briefMode !== "live") forbid("BRIEF_MODE", "live");
      if (env.EMAIL_TRANSPORT !== "resend") forbid("EMAIL_TRANSPORT", "resend");
      if (env.TELEGRAM_MODE !== "live") forbid("TELEGRAM_MODE", "live");
      if (env.CAL_EVENT_TYPE_IDS.length === 0) {
        ctx.addIssue({ code: "custom", path: ["CAL_EVENT_TYPE_IDS"], message: "obligatoire en production" });
      }
      requireKey("CAL_DIRECT_EVENT_TYPE_ID", "en production");
      for (const key of ["REVIEW_RELAUNCH_MINUTES", "REVIEW_TIMEOUT_MINUTES"] as const) {
        if (env[key] !== undefined) ctx.addIssue({ code: "custom", path: [key], message: "interdit en production" });
      }
    }
  })
  .transform((env) => {
    const withBrief = { ...env, BRIEF_MODE: env.BRIEF_MODE ?? env.ANALYZER_MODE };
    return env.TELEGRAM_MODE === "fake"
      ? {
          ...withBrief,
          TELEGRAM_CHAT_ID: env.TELEGRAM_CHAT_ID ?? DEV_TELEGRAM_CHAT_ID,
          TELEGRAM_WEBHOOK_SECRET: env.TELEGRAM_WEBHOOK_SECRET ?? DEV_TELEGRAM_WEBHOOK_SECRET,
        }
      : withBrief;
  });

export type Env = z.infer<typeof EnvSchema>;

/** Valide un environnement brut. Les messages ne contiennent jamais les valeurs. */
export function parseEnv(raw: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(racine)"} : ${issue.message}`)
      .join(" ; ");
    throw new Error(`Configuration invalide : ${details}`);
  }
  return result.data;
}

let cached: Env | undefined;

/**
 * Environnement validé, lu à la première utilisation (et non à l'import),
 * pour que `next build` n'exige pas les secrets.
 */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Réservé aux tests. */
export function resetEnvCache(): void {
  cached = undefined;
}

export function isProduction(): boolean {
  return process.env.VERCEL_ENV === "production";
}

/**
 * Event types acceptés par le webhook : ceux de CAL_EVENT_TYPE_IDS, plus
 * l'event « Rendez-vous direct ». Liste vide (dev) : aucun filtre.
 */
export function allowedEventTypeIds(env: Pick<Env, "CAL_EVENT_TYPE_IDS" | "CAL_DIRECT_EVENT_TYPE_ID"> = getEnv()): string[] {
  if (env.CAL_EVENT_TYPE_IDS.length === 0) return [];
  return [...new Set([...env.CAL_EVENT_TYPE_IDS, ...(env.CAL_DIRECT_EVENT_TYPE_ID ? [env.CAL_DIRECT_EVENT_TYPE_ID] : [])])];
}

/** Durées du doute : 24 h et 4 h, sauf réglage de dev. */
export function reviewTimings(env: Pick<Env, "REVIEW_TIMEOUT_MINUTES" | "REVIEW_RELAUNCH_MINUTES"> = getEnv()): ReviewTimings {
  return {
    timeoutMs: env.REVIEW_TIMEOUT_MINUTES !== undefined ? env.REVIEW_TIMEOUT_MINUTES * MINUTE_MS : DEFAULT_REVIEW_TIMINGS.timeoutMs,
    relaunchMs:
      env.REVIEW_RELAUNCH_MINUTES !== undefined ? env.REVIEW_RELAUNCH_MINUTES * MINUTE_MS : DEFAULT_REVIEW_TIMINGS.relaunchMs,
  };
}
