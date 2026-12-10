import { z } from "zod";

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

    ANALYZER_MODE: z.enum(["live", "fake"]).default("live"),
    ANTHROPIC_API_KEY: optionalString,
    ANTHROPIC_MODEL: z.string().min(1).default("claude-opus-5-5"),

    EMAIL_TRANSPORT: z.enum(["resend", "smtp"]).default("resend"),
    /** Expéditeur, ex. « Prénom Nom <contact@domaine.fr> ». */
    EMAIL_FROM: z.string().min(3),
    RESEND_API_KEY: optionalString,
    SMTP_HOST: z.string().min(1).default("127.0.0.1"),
    SMTP_PORT: z.coerce.number().int().positive().default(54325),
  })
  .superRefine((env, ctx) => {
    const requireKey = (key: keyof typeof env, reason: string) => {
      if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: `obligatoire ${reason}` });
    };
    const forbid = (key: keyof typeof env, expected: string) =>
      ctx.addIssue({ code: "custom", path: [key], message: `doit valoir « ${expected} » en production` });

    if (env.CAL_API_MODE === "live") requireKey("CAL_API_KEY", "quand CAL_API_MODE=live");
    if (env.ANALYZER_MODE === "live") requireKey("ANTHROPIC_API_KEY", "quand ANALYZER_MODE=live");
    if (env.EMAIL_TRANSPORT === "resend") requireKey("RESEND_API_KEY", "quand EMAIL_TRANSPORT=resend");

    if (env.VERCEL_ENV === "production") {
      if (env.CAL_API_MODE !== "live") forbid("CAL_API_MODE", "live");
      if (env.ANALYZER_MODE !== "live") forbid("ANALYZER_MODE", "live");
      if (env.EMAIL_TRANSPORT !== "resend") forbid("EMAIL_TRANSPORT", "resend");
      if (env.CAL_EVENT_TYPE_IDS.length === 0) {
        ctx.addIssue({ code: "custom", path: ["CAL_EVENT_TYPE_IDS"], message: "obligatoire en production" });
      }
    }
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
