/** Échappement HTML : toute valeur interpolée est échappée, sauf SafeHtml. */
const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

/** Marque une chaîne comme du HTML sûr (à n'utiliser que sur du HTML construit ici). */
export function raw(value: string): SafeHtml {
  return new SafeHtml(value);
}

function render(value: unknown): string {
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(render).join("");
  if (value === null || value === undefined || value === false) return "";
  return escapeHtml(String(value));
}

/** Gabarit étiqueté : html`<p>${texte}</p>` échappe `texte`. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  let out = strings[0] ?? "";
  values.forEach((value, index) => {
    out += render(value) + (strings[index + 1] ?? "");
  });
  return new SafeHtml(out);
}

/**
 * N'accepte que les URL http(s) absolues, et `mailto:` sur demande ; sinon
 * null (lien non affiché).
 */
export function safeUrl(value: string | null | undefined, options: { mailto?: boolean } = {}): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
    return options.mailto && url.protocol === "mailto:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Petite page HTML autonome (désinscription, erreurs). */
export function noticePage(title: string, message: string): string {
  return html`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
</head>
<body style="margin:0;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2328">
<main style="max-width:480px;margin:15vh auto 0;padding:32px 28px;background:#fff;border:1px solid #e5e7eb;border-radius:8px">
<h1 style="margin:0 0 12px;font-size:22px">${title}</h1>
<p style="margin:0;font-size:16px;line-height:1.55">${message}</p>
</main>
</body>
</html>`.value;
}
