import type { ConsultantConfig } from "@/config/consultant";
import { html, raw, safeUrl, type SafeHtml } from "@/lib/html";

/**
 * Gabarit commun à tous les emails : les gabarits décrivent le contenu en
 * blocs, et ce module en produit la version HTML (échappée) et la version
 * texte. Au prospect : signature du consultant et lien « Ne plus être
 * contacté ». Au consultant (fiche, récap) : ni l'un ni l'autre.
 */
export type Inline = string | { text: string; href: string };

export type Block =
  | { type: "paragraph"; content: Inline[] }
  | { type: "button"; label: string; href: string }
  | { type: "list"; items: Inline[][] }
  | { type: "heading"; text: string }
  /** Lignes « libellé : valeur », empilées pour rester lisibles sur téléphone. */
  | { type: "kv"; rows: Array<{ label: string; value: Inline[] }> };

export interface EmailMessage {
  subject: string;
  /** Aperçu affiché par les clients mail après l'objet. */
  preheader?: string;
  /** Vide : pas de formule d'appel. */
  greeting: string;
  blocks: Block[];
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export const p = (...content: Inline[]): Block => ({ type: "paragraph", content });
export const link = (text: string, href: string): Inline => ({ text, href });
export const button = (label: string, href: string): Block => ({ type: "button", label, href });
export const list = (...items: Inline[][]): Block => ({ type: "list", items });
export const heading = (text: string): Block => ({ type: "heading", text });
export const kv = (...rows: Array<[label: string, value: Inline | Inline[]]>): Block => ({
  type: "kv",
  rows: rows.map(([label, value]) => ({ label, value: Array.isArray(value) ? value : [value] })),
});

/** « Bonjour Jean Dupont, » ou « Bonjour, ». */
export function greeting(name: string | null | undefined): string {
  const clean = name?.trim();
  return clean ? `Bonjour ${clean},` : "Bonjour,";
}

const COLORS = { text: "#1f2328", muted: "#6b7280", accent: "#1d4ed8", border: "#e5e7eb" };
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** Liens des emails : http(s), et mailto (« Repêcher » dans le récap). */
const linkUrl = (href: string) => safeUrl(href, { mailto: true });

function inlineHtml(parts: Inline[]): SafeHtml {
  return html`${parts.map((part) => {
    if (typeof part === "string") return part;
    const href = linkUrl(part.href);
    return href ? html`<a href="${href}" style="color:${COLORS.accent}">${part.text}</a>` : part.text;
  })}`;
}

function inlineText(parts: Inline[]): string {
  return parts
    .map((part) => {
      if (typeof part === "string") return part;
      const href = linkUrl(part.href);
      if (!href) return part.text;
      return part.text === href ? href : `${part.text} (${href})`;
    })
    .join("");
}

function blockHtml(block: Block): SafeHtml {
  switch (block.type) {
    case "paragraph":
      return html`<p style="margin:0 0 16px">${inlineHtml(block.content)}</p>`;
    case "button": {
      const href = linkUrl(block.href);
      if (!href) return html``;
      return html`<p style="margin:8px 0 24px"><a href="${href}" style="display:inline-block;padding:12px 20px;background:${COLORS.accent};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">${block.label}</a></p>`;
    }
    case "list":
      return html`<ul style="margin:0 0 16px;padding-left:20px">${block.items.map(
        (item) => html`<li style="margin:0 0 6px">${inlineHtml(item)}</li>`,
      )}</ul>`;
    case "heading":
      return html`<h2 style="margin:28px 0 10px;font-size:17px;line-height:1.3;border-bottom:1px solid ${COLORS.border};padding-bottom:6px">${block.text}</h2>`;
    case "kv":
      return html`${block.rows.map(
        (row) =>
          html`<p style="margin:0 0 12px"><span style="display:block;font-size:13px;color:${COLORS.muted}">${row.label}</span>${inlineHtml(row.value)}</p>`,
      )}`;
  }
}

function blockText(block: Block): string {
  switch (block.type) {
    case "paragraph":
      return inlineText(block.content);
    case "button": {
      const href = linkUrl(block.href);
      return href ? `${block.label} : ${href}` : "";
    }
    case "list":
      return block.items.map((item) => `- ${inlineText(item)}`).join("\n");
    case "heading":
      return `— ${block.text} —`;
    case "kv":
      return block.rows.map((row) => `${row.label} : ${inlineText(row.value)}`).join("\n");
  }
}

export type RenderOptions =
  | { consultant: ConsultantConfig; audience?: "prospect"; unsubscribeUrl: string }
  | { consultant: ConsultantConfig; audience: "consultant" };

/** Email au consultant : le contenu seul, avec un pied discret. */
function renderForConsultant(message: EmailMessage): RenderedEmail {
  const footer = "Envoyé par Scout.";
  const body = html`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${message.subject}</title>
</head>
<body style="margin:0;padding:0;background:#f6f7f9">
${message.preheader ? html`<div style="display:none;max-height:0;overflow:hidden">${message.preheader}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9">
<tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${COLORS.border};border-radius:8px">
<tr><td style="padding:24px 20px;font-family:${raw(FONT)};font-size:16px;line-height:1.55;color:${COLORS.text};word-break:break-word">
${message.greeting ? html`<p style="margin:0 0 16px">${message.greeting}</p>` : ""}
${message.blocks.map(blockHtml)}
</td></tr>
</table>
<p style="max-width:600px;margin:12px auto 0;font-family:${raw(FONT)};font-size:12px;color:${COLORS.muted}">${footer}</p>
</td></tr>
</table>
</body>
</html>`;
  const text = [message.greeting, ...message.blocks.map(blockText), "--", footer].filter(Boolean).join("\n\n");
  return { subject: message.subject, html: body.value, text: `${text}\n` };
}

export function renderEmail(message: EmailMessage, options: RenderOptions): RenderedEmail {
  if (options.audience === "consultant") return renderForConsultant(message);
  const { consultant, unsubscribeUrl } = options;
  const website = safeUrl(consultant.website);
  const footerIntro = `Vous recevez cet email suite à votre demande d'appel découverte avec ${consultant.name}.`;

  const body = html`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${message.subject}</title>
</head>
<body style="margin:0;padding:0;background:#f6f7f9">
${message.preheader ? html`<div style="display:none;max-height:0;overflow:hidden">${message.preheader}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9">
<tr><td align="center" style="padding:24px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${COLORS.border};border-radius:8px">
<tr><td style="padding:32px 28px;font-family:${raw(FONT)};font-size:16px;line-height:1.55;color:${COLORS.text}">
${message.greeting ? html`<p style="margin:0 0 16px">${message.greeting}</p>` : ""}
${message.blocks.map(blockHtml)}
<p style="margin:24px 0 0">Bien à vous,<br>${consultant.name}<br><span style="color:${COLORS.muted}">${consultant.title}</span>${
    website ? html`<br><a href="${website}" style="color:${COLORS.muted}">${website.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a>` : ""
  }</p>
</td></tr>
</table>
<p style="max-width:560px;margin:16px auto 0;font-family:${raw(FONT)};font-size:12px;line-height:1.5;color:${COLORS.muted}">${footerIntro}<br><a href="${unsubscribeUrl}" style="color:${COLORS.muted}">Ne plus être contacté</a></p>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    message.greeting,
    ...message.blocks.map(blockText),
    ["Bien à vous,", consultant.name, consultant.title, website ?? ""].filter(Boolean).join("\n"),
    "--",
    `${footerIntro}\nNe plus être contacté : ${unsubscribeUrl}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { subject: message.subject, html: body.value, text: `${text}\n` };
}
