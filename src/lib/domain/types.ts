import type { AnswerKey } from "@/config/booking-fields";
import type { Database } from "@/lib/db/database.types";

type Enums = Database["public"]["Enums"];

export type InquirySource = Enums["inquiry_source"];
export type InquiryStatus = Enums["inquiry_status"];
export type DecisionAuthor = Enums["decision_author"];
export type ReasonCode = Enums["reason_code"];
export type AlternativeKind = Enums["alternative_kind"];
export type BookingStatus = Enums["booking_status"];
export type EmailKind = Enums["email_kind"];
export type EmailStatus = Enums["email_status"];
export type EmailRefusalReason = Enums["email_refusal_reason"];
export type WebhookStatus = Enums["webhook_status"];
export type WebhookSource = Enums["webhook_source"];
export type BookingClosedReason = Enums["booking_closed_reason"];
export type PromptKind = Enums["prompt_kind"];
export type PromptResolution = Enums["prompt_resolution"];
export type Attendance = Enums["attendance"];
export type EmailRecipient = Enums["email_recipient"];

/** Réponses du questionnaire, normalisées (null = sans réponse). */
export type Answers = Record<AnswerKey, string | null>;
