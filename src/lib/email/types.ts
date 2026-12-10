import type { ConsultantConfig } from "@/config/consultant";

/** Données fournies par la passerelle aux gabarits d'un email au consultant (fiche, récap). */
export interface ConsultantRenderContext {
  consultant: ConsultantConfig;
  /**
   * Date de première tentative de cet email (création de la ligne
   * outbound_emails). Stable d'un essai à l'autre : un nouvel essai produit
   * exactement le même contenu, condition de l'idempotence côté Resend.
   */
  issuedAt: Date;
}

/** Données fournies par la passerelle aux gabarits et aux pièces jointes d'un email au prospect. */
export interface RenderContext extends ConsultantRenderContext {
  prospect: { name: string | null; email: string };
}

export interface EmailAttachment {
  filename: string;
  content: string;
  contentType: string;
}
