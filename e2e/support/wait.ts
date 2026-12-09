/**
 * Attentes bornées sur un état observable. Jamais de pause aveugle : on
 * interroge l'état jusqu'à ce qu'il soit atteint, ou on surveille qu'il ne
 * se produit pas pendant une fenêtre fixée par le calendrier du parcours.
 */

const INTERVAL_MS = 500;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Attend que `probe` renvoie une valeur (ni null, ni undefined, ni false). */
export async function waitFor<T>(
  what: string,
  probe: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  timeoutMs = 60_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== null && value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`Attendu en ${Math.round(timeoutMs / 1000)} s : ${what}`);
    await pause(INTERVAL_MS);
  }
}

/**
 * Vérifie que `probe` reste vrai jusqu'à `until` (par exemple : aucun rappel
 * jusqu'à 30 s après l'heure où il serait parti). Échoue dès qu'il devient faux.
 */
export async function holdsUntil(what: string, until: Date, probe: () => boolean | Promise<boolean>): Promise<void> {
  for (;;) {
    if (!(await probe())) throw new Error(`Non respecté avant ${until.toISOString()} : ${what}`);
    if (Date.now() > until.getTime()) return;
    await pause(INTERVAL_MS);
  }
}
