import { bookingFields } from "./booking-fields";

/**
 * Champs du formulaire de routage Cal.com (spec dans docs/PLAN.md). Leurs
 * identifiants sont les slugs des champs de réservation : Cal.com transmet
 * ainsi les réponses aux champs cachés de l'event « Appel découverte ».
 * Un identifiant absent du payload donne une réponse vide, jamais une erreur.
 */
export const routingFormFields = {
  name: "name",
  email: "email",
  ...bookingFields,
} as const;
