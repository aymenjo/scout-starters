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

/** « 2026-11-30 » : date du calendrier de Paris. */
export function formatParisIsoDate(date: Date): string {
  const p = parts(date, { year: "numeric", month: "2-digit", day: "2-digit" });
  return `${p.year}-${p.month}-${p.day}`;
}

/** Décalage de Paris sur UTC à un instant donné (1 h ou 2 h). */
function parisOffsetMs(date: Date): number {
  const p = parts(date, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Minuit, heure de Paris, d'un jour du calendrier (mois de 1 à 12 ; jour hors bornes accepté). */
function parisMidnight(year: number, month: number, day: number): Date {
  const utc = Date.UTC(year, month - 1, day);
  // Pas de changement d'heure à minuit à Paris : deux itérations suffisent.
  const first = utc - parisOffsetMs(new Date(utc));
  return new Date(utc - parisOffsetMs(new Date(first)));
}

/**
 * Semaine écoulée, heure de Paris : du lundi 0 h de la semaine précédente
 * (inclus) au lundi 0 h de la semaine en cours (exclu).
 */
export function parisWeekBounds(now: Date): { from: Date; to: Date; weekStart: string } {
  const p = parts(now, { year: "numeric", month: "2-digit", day: "2-digit" });
  const [year, month, day] = [Number(p.year), Number(p.month), Number(p.day)];
  const sinceMonday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  const from = parisMidnight(year, month, day - sinceMonday - 7);
  return { from, to: parisMidnight(year, month, day - sinceMonday), weekStart: formatParisIsoDate(from) };
}
