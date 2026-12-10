/**
 * Garde du build : en prod (VERCEL_ENV=production), échoue tant que la config
 * du consultant contient des valeurs « A_REMPLACER ». Ailleurs, avertit seulement.
 */
import { consultantPlaceholders } from "../src/config/consultant";

const missing = consultantPlaceholders();
const production = process.env.VERCEL_ENV === "production";

if (missing.length === 0) {
  console.log("check-config : config du consultant complète.");
} else if (production) {
  console.error(
    `check-config : build de prod refusé, valeurs à remplir dans src/config/consultant.ts :\n  - ${missing.join("\n  - ")}`,
  );
  process.exit(1);
} else {
  console.warn(
    `check-config : ${missing.length} valeur(s) « A_REMPLACER » dans src/config/consultant.ts (bloquant en prod).`,
  );
}
