import { readFileSync } from "node:fs";
import { NEXT_LOG } from "./stack";

/**
 * Journaux JSON du serveur de la suite (src/lib/log.ts) : seule trace de
 * Telegram et Cal.com simulés (messages envoyés, édités, motifs transmis).
 */

export type LogEntry = Record<string, unknown> & { msg: string };

export function serverLog(msg?: string): LogEntry[] {
  const entries: LogEntry[] = [];
  for (const line of readFileSync(NEXT_LOG, "utf8").split("\n")) {
    const start = line.indexOf("{");
    if (start === -1) continue;
    try {
      const entry = JSON.parse(line.slice(start)) as LogEntry;
      if (typeof entry.msg === "string" && (!msg || entry.msg === msg)) entries.push(entry);
    } catch {
      // ligne de next dev, pas une entrée JSON
    }
  }
  return entries;
}

export interface FakeTelegramMessage {
  messageId: number;
  replyTo: number | null;
  buttons: string[];
  text: string;
}

/** Messages envoyés au consultant (Telegram simulé). */
export function telegramSent(): FakeTelegramMessage[] {
  return serverLog("telegram.fake.send") as unknown as FakeTelegramMessage[];
}

/** Messages édités (décision affichée, boutons retirés). */
export function telegramEdits(messageId: number): Array<{ messageId: number; text: string }> {
  return (serverLog("telegram.fake.edit") as unknown as Array<{ messageId: number; text: string }>).filter(
    (entry) => entry.messageId === messageId,
  );
}

/** Actions transmises à Cal.com (simulé) pour une réservation. */
export function calActions(calUid: string): Array<{ msg: string; reason?: string }> {
  return serverLog().filter(
    (entry) => entry.msg.startsWith("cal.fake.") && entry.msg !== "cal.fake.get" && entry.calUid === calUid,
  ) as Array<{ msg: string; reason?: string }>;
}
