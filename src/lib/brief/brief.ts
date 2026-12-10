import type { CalApi } from "@/lib/cal/api";
import { freshMeetingUrl } from "@/lib/cal/meeting-url";
import type * as repo from "@/lib/db/repo";
import type { ReminderBooking } from "@/lib/db/repo";
import { briefPlan, nextWake } from "@/lib/domain/schedule";
import type { Gateway } from "@/lib/email/gateway";
import { briefKey } from "@/lib/email/keys";
import { consultantBriefEmail } from "@/lib/email/templates/consultant-brief";
import type { StepRunner } from "@/lib/inngest/steps";
import { log } from "@/lib/log";
import type { TelegramApi } from "@/lib/telegram/api";
import { briefNoticeMessage } from "@/lib/telegram/messages";
import type { BriefGenerator } from "./generator/types";

/**
 * Fiche d'un rendez-vous confirmé (scout/booking.followup) :
 * 1. préparée à début − 3 h (tout de suite si c'est passé) : synthèse,
 *    3 questions, quelques lignes lues sur le site, enregistrées dans briefs ;
 * 2. envoyée par email au consultant à début − 1 h, puis annoncée sur
 *    Telegram en version condensée.
 *
 * Avant chaque étape, une garde vérifie que la réservation est acceptée,
 * ouverte et que l'horaire n'a pas changé (un décalage est une nouvelle
 * réservation, avec sa propre fiche). Annulée par la fermeture de la
 * réservation (cancelOn). Envoyée même si le prospect s'est désinscrit :
 * elle est pour le consultant. Si Claude ou le site échouent, la fiche part
 * sans les parties manquantes.
 */

export type BriefRepo = Pick<
  typeof repo,
  "getReminderBooking" | "setMeetingUrl" | "getBriefSubject" | "getBrief" | "insertBrief" | "createBriefNotice" | "setPromptMessage"
>;

export interface BriefDeps {
  repo: BriefRepo;
  generator: BriefGenerator;
  gateway: Pick<Gateway, "send">;
  cal: Pick<CalApi, "getBooking">;
  telegram: Pick<TelegramApi, "sendMessage">;
  /** Horloge (réglable dans les tests). Lue seulement dans des étapes. */
  now?: () => Date;
}

export interface BriefOutcome {
  status: "done" | "stopped" | "late";
  /** Étapes faites : `prepared`, `email:<issue>`, `notice:<issue>`. */
  results: string[];
}

function stillOn(booking: ReminderBooking, startAt: string): boolean {
  return booking.status === "accepted" && booking.closedReason === null && booking.startAt === startAt;
}

export async function runBookingBrief(input: { bookingId: string }, deps: BriefDeps, step: StepRunner): Promise<BriefOutcome> {
  const now = deps.now ?? (() => new Date());
  const { bookingId } = input;
  const results: string[] = [];
  const load = (id: string) =>
    step.run(id, async () => ({ booking: await deps.repo.getReminderBooking(bookingId), now: now().toISOString() }));

  const initial = await load("load");
  const { startAt } = initial.booking;
  if (!stillOn(initial.booking, startAt)) return { status: "stopped", results };
  const plan = briefPlan(new Date(initial.now), new Date(startAt));
  if (!plan) return { status: "late", results };

  /** Sommeil par tranches jusqu'à `at`, réservation relue à chaque réveil ; false si elle n'est plus d'actualité. */
  async function waitUntil(phase: string, at: Date): Promise<boolean> {
    for (let round = 0; ; round++) {
      const check = await load(`check-${phase}-${round}`);
      if (!stillOn(check.booking, startAt)) return false;
      if (Date.parse(check.now) >= at.getTime()) return true;
      await step.sleepUntil(`sleep-${phase}-${round}`, nextWake(new Date(check.now), at));
    }
  }

  if (!(await waitUntil("prepare", plan.prepareAt))) return { status: "stopped", results };
  const prepared = await step.run("prepare", async () => {
    const booking = await deps.repo.getReminderBooking(bookingId);
    if (!stillOn(booking, startAt)) return false;
    if (await deps.repo.getBrief(bookingId)) return true;
    const subject = await deps.repo.getBriefSubject(bookingId);
    const content = await deps.generator.generate({
      source: subject.source,
      company: subject.prospect.company,
      role: subject.prospect.role,
      website: subject.prospect.website,
      answers: subject.answers,
      reason: subject.reason,
      summary: subject.summary,
    });
    if (content.error) log.warn("brief.partial", { bookingId, generator: content.generator, error: content.error });
    await deps.repo.insertBrief({ bookingId, inquiryId: subject.inquiryId, ...content });
    return true;
  });
  if (!prepared) return { status: "stopped", results };
  results.push("prepared");

  if (!(await waitUntil("send", plan.sendAt))) return { status: "stopped", results };
  const email = await step.run("send", async () => {
    const booking = await deps.repo.getReminderBooking(bookingId);
    if (!stillOn(booking, startAt)) return "stopped";
    if (now().getTime() >= Date.parse(startAt)) return "late";
    const meeting = await freshMeetingUrl(deps, booking);
    if (meeting.closed) {
      log.warn("brief.closed_in_cal", { bookingId });
      return "stopped";
    }
    const [subject, brief] = await Promise.all([deps.repo.getBriefSubject(bookingId), deps.repo.getBrief(bookingId)]);
    const result = await deps.gateway.send({
      recipient: "consultant",
      kind: "consultant_brief",
      idempotencyKey: briefKey(bookingId),
      inquiryId: booking.inquiryId,
      bookingId,
      render: (ctx) => consultantBriefEmail({ subject, brief, meetingUrl: meeting.url }, ctx),
    });
    return result.status;
  });
  if (email === "stopped" || email === "late") return { status: email, results };
  results.push(`email:${email}`);

  const notice = await step.run("notice", async () => {
    const booking = await deps.repo.getReminderBooking(bookingId);
    const prompt = await deps.repo.createBriefNotice({ inquiryId: booking.inquiryId, bookingId });
    if (prompt.messageId !== null) return "already";
    const [subject, brief] = await Promise.all([deps.repo.getBriefSubject(bookingId), deps.repo.getBrief(bookingId)]);
    const { messageId } = await deps.telegram.sendMessage(
      briefNoticeMessage({
        ...subject.prospect,
        startAt,
        summaryLine: brief?.summaryLine ?? null,
        questions: brief?.questions ?? [],
        meetingUrl: booking.meetingUrl,
      }),
    );
    await deps.repo.setPromptMessage(prompt.id, "message_id", messageId);
    return "sent";
  });
  results.push(`notice:${notice}`);
  return { status: "done", results };
}
