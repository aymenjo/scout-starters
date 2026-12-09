/**
 * Étapes durables vues par la logique de Scout : un sous-ensemble des outils
 * d'Inngest, pour tester les parcours sans Inngest (voir
 * test/support/steps.ts).
 */

export interface OutgoingEvent {
  name: string;
  data: Record<string, unknown>;
  /** Clé de dédoublonnage côté Inngest (24 h). */
  id?: string;
}

export interface StepRunner {
  /** Effet mémorisé : rejoué tel quel lors des relectures. */
  run<T>(id: string, fn: () => Promise<T>): Promise<T>;
  /** Sommeil durable jusqu'à une date. */
  sleepUntil(id: string, at: Date): Promise<void>;
  /** Envoi d'événements mémorisé (jamais renvoyés lors d'une relecture). */
  sendEvent(id: string, events: OutgoingEvent | OutgoingEvent[]): Promise<void>;
}

/** Outils d'Inngest dont Scout se sert (typage structurel). */
interface InngestStepTools {
  run(id: string, fn: () => Promise<unknown>): Promise<unknown>;
  sleepUntil(id: string, time: Date): Promise<void>;
  sendEvent(id: string, payload: OutgoingEvent | OutgoingEvent[]): Promise<unknown>;
}

/**
 * Adaptateur. Les valeurs renvoyées par les étapes de Scout sont déjà
 * sérialisables (chaînes, nombres, booléens, null, objets de ceux-ci) :
 * Jsonify<T> et T coïncident.
 */
export function toStepRunner(step: unknown): StepRunner {
  const tools = step as InngestStepTools;
  return {
    run: <T>(id: string, fn: () => Promise<T>) => tools.run(id, fn) as Promise<T>,
    sleepUntil: (id, at) => tools.sleepUntil(id, at),
    sendEvent: async (id, events) => {
      await tools.sendEvent(id, events);
    },
  };
}
