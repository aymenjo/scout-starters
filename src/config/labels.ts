import type { AlternativeKind, Attendance, DecisionAuthor, InquirySource, InquiryStatus, ReasonCode } from "@/lib/domain/types";

/**
 * Libellés montrés au consultant (Telegram, fiche, récap). Jamais au
 * prospect : le motif interne reste chez Scout.
 */

export const REASON_LABELS: Record<ReasonCode, string> = {
  budget_below_minimum: "budget insuffisant",
  individual: "particulier",
  solo_freelancer: "indépendant seul",
  company_too_large: "plus de 50 personnes",
  start_too_far: "démarrage lointain",
  start_unknown: "démarrage inconnu",
  out_of_scope: "hors périmètre",
  unclear_need: "besoin flou",
  other: "autre",
};

export const ALTERNATIVE_LABELS: Record<AlternativeKind, string> = {
  come_back_later: "« revenez quand le projet sera mûr »",
  free_resources: "ressources gratuites",
};

export const SOURCE_LABELS: Record<InquirySource, string> = {
  routing_form: "formulaire",
  booking: "réservation",
  direct_link: "lien « Repêcher »",
};

export const ATTENDANCE_LABELS: Record<Attendance, string> = {
  absent: "Absent",
  relevant: "Présent – pertinent",
  not_relevant: "Présent – pas pertinent",
};

export const AUTHOR_LABELS: Record<DecisionAuthor, string> = {
  rule: "règle",
  scout: "Scout",
  consultant: "consultant",
  default: "défaut",
};

export const STATUS_LABELS: Record<InquiryStatus, string> = {
  screened_out: "écartée par le formulaire",
  pending: "en attente",
  qualified: "qualifiée",
  not_qualified: "refusée",
  in_review: "en doute",
  replaced: "remplacée",
};
