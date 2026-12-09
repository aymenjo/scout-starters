/** Affichage des dates en heure de Paris (les dates sont stockées en UTC). */
export const PARIS_TZ = "Europe/Paris";

function parts(date: Date, options: Intl.DateTimeFormatOptions): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("fr-FR", { timeZone: PARIS_TZ, ...options }).formatToParts(date)) {
    out[part.type] = part.value;
  }
  return out;
}

/** « mardi 10 novembre », « mardi 1er décembre » */
export function formatParisDate(date: Date): string {
  const p = parts(date, { weekday: "long", day: "numeric", month: "long" });
  return `${p.weekday} ${p.day === "1" ? "1er" : p.day} ${p.month}`;
}

/** « 14 h 30 », ou « 14 h » pour une heure pile. */
export function formatParisTime(date: Date): string {
  const p = parts(date, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const hour = String(Number(p.hour));
  return p.minute === "00" ? `${hour} h` : `${hour} h ${p.minute}`;
}

/** « mardi 10 novembre à 14 h 30 » */
export function formatParisDateTime(date: Date): string {
  return `${formatParisDate(date)} à ${formatParisTime(date)}`;
}
