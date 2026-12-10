import { formatParisDate, formatParisDateTime } from "@/lib/dates";
import { buildIcs } from "@/lib/email/ics";
import { greeting, link, list, p, button, type EmailMessage } from "@/lib/email/layout";
import type { EmailAttachment, RenderContext } from "@/lib/email/types";
import { safeUrl } from "@/lib/html";

export interface BookingConfirmedInput {
  startAt: Date;
  endAt: Date;
  meetingUrl: string | null;
  /** iCalUID Cal.com, sinon uid de la réservation. */
  icalUid: string;
}

function durationLabel(start: Date, end: Date): string {
  const minutes = Math.round((end.getTime() - start.getTime()) / 60000);
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${String(rest).padStart(2, "0")}` : `${hours} h`;
}

/**
 * Confirmation du rendez-vous. Phase 1 : pas de lien « je décale » (les
 * décalages ne sont traités qu'en phase 2).
 */
export function bookingConfirmedEmail(input: BookingConfirmedInput, ctx: RenderContext): EmailMessage {
  const when = formatParisDateTime(input.startAt);
  const meetingUrl = safeUrl(input.meetingUrl);
  return {
    subject: `Votre appel découverte du ${formatParisDate(input.startAt)} est confirmé`,
    preheader: `Rendez-vous le ${when} (heure de Paris).`,
    greeting: greeting(ctx.prospect.name),
    blocks: [
      p("Merci pour votre demande : notre appel découverte est confirmé."),
      list(
        [`Date : ${when} (heure de Paris)`],
        [`Durée : ${durationLabel(input.startAt, input.endAt)}`],
        meetingUrl ? ["Visio : ", link(meetingUrl, meetingUrl)] : ["Visio : le lien vous sera communiqué avant l'appel"],
      ),
      ...(meetingUrl ? [button("Rejoindre l'appel", meetingUrl)] : []),
      p("L'invitation est jointe à cet email : ouvrez-la pour ajouter le rendez-vous à votre agenda."),
      p("D'ici là, vous pouvez répondre à cet email pour me transmettre tout élément utile à notre échange."),
    ],
  };
}

export function bookingConfirmedAttachments(input: BookingConfirmedInput, ctx: RenderContext): EmailAttachment[] {
  const meetingUrl = safeUrl(input.meetingUrl);
  const ics = buildIcs({
    uid: input.icalUid,
    sequence: 0,
    stamp: ctx.issuedAt,
    start: input.startAt,
    end: input.endAt,
    summary: `${ctx.consultant.meetingTitle} avec ${ctx.consultant.name}`,
    description: meetingUrl ? `Lien de l'appel : ${meetingUrl}` : undefined,
    location: meetingUrl,
    url: meetingUrl,
    organizer: { name: ctx.consultant.name, email: ctx.consultant.email },
    attendee: { name: ctx.prospect.name, email: ctx.prospect.email },
  });
  return [{ filename: "invitation.ics", content: ics, contentType: "text/calendar; charset=utf-8; method=REQUEST" }];
}
