/**
 * Marqueur des valeurs à fournir par le consultant. Tant qu'il en reste :
 * le build de prod échoue (scripts/check-config.ts) et la passerelle refuse
 * d'envoyer en prod (motif placeholder_config).
 */
export const PLACEHOLDER = "A_REMPLACER";

/** Chemins (ex. `consultant.freeResources[0].url`) dont la valeur contient le marqueur. */
export function findPlaceholders(value: unknown, path = ""): string[] {
  if (typeof value === "string") return value.includes(PLACEHOLDER) ? [path || "(racine)"] : [];
  if (Array.isArray(value)) return value.flatMap((item, index) => findPlaceholders(item, `${path}[${index}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => findPlaceholders(item, path ? `${path}.${key}` : key));
  }
  return [];
}
