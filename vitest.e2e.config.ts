import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Tests de bout en bout : la suite lance sa propre pile locale (next dev et
 * serveur de dev Inngest, en mode simulé), fait de vrais appels HTTP signés,
 * puis observe la base Supabase locale, Mailpit et les journaux du serveur.
 * Prérequis : `npx supabase start`. Lancement : `npm run test:e2e`.
 */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["e2e/**/*.spec.ts"],
    globalSetup: ["e2e/support/global-setup.ts"],
    setupFiles: ["e2e/support/load-env.ts"],
    // Les parcours attendent des échéances réelles (doute, rappels) : les
    // fichiers tournent tous en même temps pour que la suite dure le temps
    // du plus long, pas leur somme.
    maxWorkers: 16,
    testTimeout: 5 * 60_000,
    hookTimeout: 3 * 60_000,
    env: { TZ: "UTC" },
  },
});
