import { calBookingLinks } from "@/lib/cal/links";
import { formatParisDate, formatParisDateTime, formatParisTime } from "@/lib/dates";
import { button, greeting, link, p, type EmailMessage } from "@/lib/email/layout";
import type { RenderContext } from "@/lib/email/types";
import { safeUrl } from "@/lib/html";

export interface ReminderInput {
  startAt: Date;
  calUid: string;
}

/** Rappel de la veille, avec les liens natifs Cal.com « je décale » et « j'annule ». */
export function reminderDayBeforeEmail(input: ReminderInput, ctx: RenderContext): EmailMessage {
  const when = formatParisDateTime(input.startAt);
  const links = calBookingLinks(input.calUid, ctx.consultant.bookingUrl);
  return {
    subject: `Rappel : ${ctx.consultant.meetingTitle} le ${formatParisDate(input.startAt)} à ${formatParisTime(input.startAt)}`,
    preheader: `Rendez-vous le ${when} (heure de Paris).`,
    greeting: greeting(ctx.prospect.name),
    blocks: [
      p(`Petit rappel : nous avons rendez-vous le ${when} (heure de Paris).`),
      p("Le lien de l'appel vous sera rappelé une heure avant."),
      p(
        "Un empêchement ? Vous pouvez ",
        link("décaler le rendez-vous", links.reschedule),
        " ou ",
        link("l'annuler", links.cancel),
        " en un clic.",
      ),
    ],
  };
}

export interface HourBeforeInput extends ReminderInput {
  meetingUrl: string | null;
}

/** Rappel une heure avant, avec le lien de l'appel ; à défaut, renvoi à l'invitation Cal.com. */
export function reminderHourBeforeEmail(input: HourBeforeInput, ctx: RenderContext): EmailMessage {
  const time = formatParisTime(input.startAt);
  const meetingUrl = safeUrl(input.meetingUrl);
  return {
    subject: `${ctx.consultant.meetingTitle} à ${time} : le lien de l'appel`,
    preheader: `Rendez-vous à ${time} (heure de Paris).`,
    greeting: greeting(ctx.prospect.name),
    blocks: [
      p(`Nous avons rendez-vous dans une heure, à ${time} (heure de Paris).`),
      ...(meetingUrl
        ? [button("Rejoindre l'appel", meetingUrl)]
        : [p("Le lien de l'appel figure dans l'invitation envoyée par Cal.com.")]),
      p("À tout à l'heure."),
    ],
  };
}
