import type * as repo from "@/lib/db/repo";
import { log } from "@/lib/log";
import type { TelegramApi } from "./api";
import { alertMessage } from "./messages";

/**
 * Alerte au consultant quand un traitement échoue définitivement : la
 * réservation est à traiter à la main dans Cal.com. Enregistrée dans
 * consultant_prompts (kind = alert) pour l'audit.
 *
 * Ne lève jamais : une alerte qui échoue est journalisée, elle ne doit pas
 * masquer l'échec qu'elle signale.
 */
export async function sendAlert(
  deps: { repo: Pick<typeof repo, "createAlertPrompt" | "setPromptMessage">; telegram: Pick<TelegramApi, "sendMessage"> },
  input: { title: string; details: string[]; inquiryId?: string | null; bookingId?: string | null },
): Promise<void> {
  try {
    const prompt = await deps.repo.createAlertPrompt({
      inquiryId: input.inquiryId ?? null,
      bookingId: input.bookingId ?? null,
    });
    const { messageId } = await deps.telegram.sendMessage(alertMessage(input));
    await deps.repo.setPromptMessage(prompt.id, "message_id", messageId);
  } catch (error) {
    log.error("alert.failed", { title: input.title, inquiryId: input.inquiryId ?? null, err: error });
  }
}
