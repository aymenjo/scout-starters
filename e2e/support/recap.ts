import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { INNGEST_URL } from "./stack";

/** Demandes de récap : par l'événement directement, ou par `npm run recap`. */

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Envoie scout/recap.requested au serveur de dev Inngest (même id d'événement que le script). */
export async function requestRecap(data: { requestId: string; from?: string; to?: string }): Promise<void> {
  const response = await fetch(`${INNGEST_URL}/e/e2e`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "scout/recap.requested", id: `recap:${data.requestId}`, data }),
  });
  if (!response.ok) throw new Error(`Inngest a refusé l'événement : ${response.status} ${await response.text()}`);
}

/**
 * Lance `npm run recap -- <args>` comme le consultant, avec la seule
 * configuration de `.env.local` (INNGEST_DEV compris), et renvoie le
 * requestId affiché.
 */
export async function runRecapScript(args: string[] = []): Promise<string> {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("INNGEST_")) delete env[name];
  const { stdout } = await promisify(execFile)("npm", ["run", "--silent", "recap", "--", ...args], { cwd: ROOT, env });
  const requestId = /requestId=(\S+)/.exec(stdout)?.[1];
  if (!requestId) throw new Error(`requestId absent de la sortie : ${stdout}`);
  return requestId;
}
