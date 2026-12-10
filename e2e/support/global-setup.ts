import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, openSync, closeSync } from "node:fs";
import { connect } from "node:net";
import {
  APP_URL,
  E2E_SERVER_ENV,
  INNGEST_LOG,
  INNGEST_URL,
  LOG_DIR,
  loadLocalEnv,
  MAILPIT_URL,
  NEXT_LOG,
  requireEnv,
} from "./stack";

/**
 * Lance la pile de la suite : next dev (:3000) puis le serveur de dev Inngest
 * (:8288), avec l'environnement simulé de E2E_SERVER_ENV. Supabase local et
 * Mailpit doivent déjà tourner (`npx supabase start`). Journaux dans
 * test-results/e2e/ : les tests lisent next.log pour observer Telegram et
 * Cal.com simulés.
 */

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

async function reachable(url: string, init?: RequestInit): Promise<boolean> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(3_000) });
    return response.status < 500;
  } catch {
    return false;
  }
}

async function until<T>(what: string, timeoutMs: number, probe: () => Promise<T | null>): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe().catch(() => null);
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`Pile de bout en bout : ${what} (délai de ${timeoutMs / 1000} s dépassé)`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

function start(command: string, args: string[], logPath: string): ChildProcess {
  const fd = openSync(logPath, "w");
  const child = spawn(command, args, {
    env: { ...process.env, ...E2E_SERVER_ENV },
    stdio: ["ignore", fd, fd],
    detached: true,
  });
  closeSync(fd);
  return child;
}

function stop(child: ChildProcess | undefined): Promise<void> {
  if (!child?.pid || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {}
      resolve();
    }, 10_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      process.kill(-child.pid!, "SIGTERM");
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

export default async function setup(): Promise<() => Promise<void>> {
  loadLocalEnv();
  const supabaseUrl = requireEnv("SUPABASE_URL");
  const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  requireEnv("CAL_WEBHOOK_SECRET");
  requireEnv("TOKEN_SECRET");

  if (!(await reachable(`${supabaseUrl}/rest/v1/`, { headers: { apikey: serviceKey } }))) {
    throw new Error("Supabase local injoignable : lance `npx supabase start`.");
  }
  if (!(await reachable(`${MAILPIT_URL}/api/v1/messages?limit=1`))) {
    throw new Error(`Mailpit injoignable sur ${MAILPIT_URL} : lance \`npx supabase start\`.`);
  }
  for (const [port, name] of [
    [3000, "npm run dev"],
    [8288, "npm run dev:inngest"],
  ] as const) {
    if (await portInUse(port)) {
      throw new Error(
        `Le port ${port} est occupé (${name} ?). Arrête-le : la suite lance sa propre pile, ` +
          "en mode simulé et avec des durées de doute courtes.",
      );
    }
  }

  mkdirSync(LOG_DIR, { recursive: true });
  let next: ChildProcess | undefined;
  let inngest: ChildProcess | undefined;
  const teardown = async () => {
    await stop(inngest);
    await stop(next);
  };

  try {
    next = start("npx", ["next", "dev", "--port", "3000"], NEXT_LOG);
    const { function_count: functionCount } = await until("next dev ne répond pas sur /api/inngest", 120_000, async () => {
      const response = await fetch(`${APP_URL}/api/inngest`);
      return response.ok ? ((await response.json()) as { function_count: number }) : null;
    });

    inngest = start(
      "npx",
      ["--yes", "inngest-cli@latest", "dev", "-u", `${APP_URL}/api/inngest`, "--no-discovery"],
      INNGEST_LOG,
    );
    await until(`les ${functionCount} fonctions ne sont pas inscrites dans Inngest dev`, 120_000, async () => {
      const response = await fetch(`${INNGEST_URL}/dev`);
      if (!response.ok) return null;
      const info = (await response.json()) as { functions?: unknown[] | null };
      return (info.functions?.length ?? 0) >= functionCount ? true : null;
    });

    // Compile les routes une fois pour que le premier test ne paie pas la compilation.
    await fetch(`${APP_URL}/api/webhooks/cal`, { method: "POST", body: "{}" });
    await fetch(`${APP_URL}/api/webhooks/telegram`, { method: "POST", body: "{}" });
    await fetch(`${APP_URL}/api/desinscription?t=x`);
  } catch (error) {
    await teardown();
    throw error;
  }

  return teardown;
}
