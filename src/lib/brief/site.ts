/**
 * Site public de l'entreprise, tel que déclaré par le prospect : lu par la
 * fiche seulement s'il ressemble à un vrai site (http(s), nom de domaine,
 * ni adresse IP ni nom local).
 */
export interface CompanySite {
  /** URL à lire (schéma ajouté si absent). */
  url: string;
  /** Domaine autorisé à la lecture (sous-domaines compris), sans « www. ». */
  host: string;
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

export function companySite(website: string | null | undefined): CompanySite | null {
  const raw = website?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname.includes(".") || IPV4.test(hostname) || hostname.startsWith("[") || hostname.endsWith(".local")) {
    return null;
  }
  return { url: url.toString(), host: hostname.replace(/^www\./, "") };
}
