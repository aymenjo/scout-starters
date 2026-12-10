import { z } from "zod";
import { answerLabels, type AnswerKey } from "@/config/booking-fields";
import { routingFormFields } from "@/config/routing-form";
import type { Answers } from "@/lib/domain/types";
import { asText, CalPayloadError, isConsent, parseEnvelope } from "./payload";

/**
 * Webhook FORM_SUBMITTED du formulaire de routage :
 * `{ triggerEvent, createdAt, payload: { formId, formName, responses, … } }`.
 *
 * Calé sur la documentation Cal.com en attendant une capture réelle (écart
 * ouvert dans docs/PLAN.md) : lecture tolérante de chaque réponse,
 * `response` d'abord (texte, objet `{ label, id }` d'un choix, ou tableau),
 * puis `value` (dépréciée). Les champs dupliqués à la racine du payload
 * (compatibilité) sont ignorés.
 */

const FormPayloadSchema = z
  .object({
    formId: z.union([z.string(), z.number()]).nullish(),
    responses: z.record(z.string(), z.unknown()),
  })
  .loose();

export interface FormSubmission {
  formId: string | null;
  /** Null si absent ou invalide : rien n'est enregistré. */
  email: string | null;
  name: string | null;
  company: string | null;
  website: string | null;
  role: string | null;
  answers: Answers;
  consent: boolean;
  /** Date du webhook côté Cal.com (ISO 8601). */
  createdAt: string | null;
}

/** Réponse d'un champ ramenée à du texte : choix `{ label }`, liste de choix, texte. */
function responseText(entry: unknown): string | null {
  if (entry === null || entry === undefined) return null;
  if (typeof entry !== "object" || Array.isArray(entry)) return asText(entry);
  const record = entry as Record<string, unknown>;
  if ("response" in record) {
    const text = choiceText(record.response);
    if (text !== null) return text;
  }
  return "value" in record ? choiceText(record.value) : null;
}

function choiceText(value: unknown): string | null {
  if (Array.isArray(value)) {
    const items = value.map(choiceText).filter((item): item is string => item !== null);
    return items.length ? items.join(", ") : null;
  }
  if (value && typeof value === "object" && "label" in value) return asText((value as { label: unknown }).label);
  return asText(value);
}

/** Valide un webhook FORM_SUBMITTED et en extrait la soumission. */
export function parseFormSubmitted(json: unknown): FormSubmission {
  const envelope = parseEnvelope(json);
  if (!envelope) throw new CalPayloadError("payload Cal.com illisible");
  if (envelope.triggerEvent !== "FORM_SUBMITTED") {
    throw new CalPayloadError(`déclencheur inattendu : ${envelope.triggerEvent}`);
  }
  const result = FormPayloadSchema.safeParse(envelope.payload);
  if (!result.success) throw new CalPayloadError("payload FORM_SUBMITTED sans réponses");

  const { responses, formId } = result.data;
  const field = (identifier: string): string | null => responseText(responses[identifier]);
  const email = field(routingFormFields.email);

  return {
    formId: formId === null || formId === undefined ? null : String(formId),
    email: email && email.includes("@") ? email : null,
    name: field(routingFormFields.name),
    company: field(routingFormFields.company),
    website: field(routingFormFields.website),
    role: field(routingFormFields.role),
    answers: Object.fromEntries(
      (Object.keys(answerLabels) as AnswerKey[]).map((key) => [key, field(routingFormFields[key])]),
    ) as Answers,
    consent: isConsent(field(routingFormFields.consent)),
    createdAt: envelope.createdAt && !Number.isNaN(Date.parse(envelope.createdAt)) ? envelope.createdAt : null,
  };
}

/** Identifiant du formulaire, lu sans valider tout le payload (filtre CAL_ROUTING_FORM_ID). */
export function formIdOf(payload: unknown): string | null {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const raw = record.formId;
  return typeof raw === "number" || (typeof raw === "string" && raw.trim()) ? String(raw).trim() : null;
}
