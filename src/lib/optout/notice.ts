import type * as repo from "@/lib/db/repo";
import type { StepRunner } from "@/lib/inngest/steps";
import type { TelegramApi } from "@/lib/telegram/api";
import { optOutNoticeMessage } from "@/lib/telegram/messages";

/**
 * Désinscription d'un prospect qui a un rendez-vous prévu
 * (scout/prospect.opted_out) : le rendez-vous est maintenu, le consultant
 * est prévenu sur Telegram, une seule fois par réservation. Les rappels
 * s'arrêtent d'eux-mêmes (cancelOn, et la passerelle refuse).
 */

export type OptOutRepo = Pick<typeof repo, "findUpcomingBookings" | "createOptOutNotice" | "setPromptMessage">;

export interface OptOutDeps {
  repo: OptOutRepo;
  telegram: Pick<TelegramApi, "sendMessage">;
  /** Horloge (réglable dans les tests). Lue seulement dans une étape. */
  now?: () => Date;
}

export async function announceOptOut(
  input: { prospectId: string },
  deps: OptOutDeps,
  step: StepRunner,
): Promise<{ notices: string[] }> {
  const now = deps.now ?? (() => new Date());
  const upcoming = await step.run("find", () => deps.repo.findUpcomingBookings(input.prospectId, now()));

  const notices: string[] = [];
  for (const booking of upcoming) {
    const status = await step.run(`notice-${booking.bookingId}`, async () => {
      const notice = await deps.repo.createOptOutNotice({ inquiryId: booking.inquiryId, bookingId: booking.bookingId });
      if (notice.messageId !== null) return "already";
      const { messageId } = await deps.telegram.sendMessage(
        optOutNoticeMessage({ ...booking.prospect, startAt: booking.startAt }),
      );
      await deps.repo.setPromptMessage(notice.id, "message_id", messageId);
      return "sent";
    });
    notices.push(`${booking.bookingId}:${status}`);
  }
  return { notices };
}
