/**
 * Invitation iCalendar (RFC 5545) jointe à l'email de confirmation.
 * CRLF, lignes pliées à 75 octets, texte échappé, horaires en UTC.
 *
 * UID = iCalUID Cal.com (stable après un décalage) : en phase 2, un décalage
 * renverra le même UID avec SEQUENCE+1 pour mettre à jour l'agenda du prospect.
 */
export interface IcsInvite {
  uid: string;
  sequence: number;
  /** Horodatage de l'invitation (DTSTAMP). Stable d'un essai à l'autre. */
  stamp: Date;
  start: Date;
  end: Date;
  summary: string;
  description?: string;
  location?: string | null;
  url?: string | null;
  organizer: { name: string; email: string };
  attendee: { name?: string | null; email: string };
}

const CRLF = "\r\n";

/** 20261110T100000Z */
export function formatUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** Échappement d'une valeur TEXT. */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Valeur de paramètre (CN) : entre guillemets, sans guillemet ni caractère de contrôle. */
function paramValue(value: string): string {
  return `"${value.replace(/["\u0000-\u001f\u007f]/g, "")}"`;
}

/** Valeur sans retour à la ligne (URI, adresse). */
function singleLine(value: string): string {
  return value.replace(/[\r\n]/g, "");
}

/** Plie une ligne à 75 octets UTF-8, sans couper un caractère multi-octet. */
export function foldLine(line: string): string {
  const chunks: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const char of line) {
    const size = Buffer.byteLength(char, "utf8");
    if (bytes + size > limit) {
      chunks.push(current);
      current = "";
      bytes = 0;
      limit = 74; // l'espace de continuation compte pour un octet
    }
    current += char;
    bytes += size;
  }
  chunks.push(current);
  return chunks.join(`${CRLF} `);
}

export function buildIcs(invite: IcsInvite): string {
  const attendeeCn = invite.attendee.name ? `;CN=${paramValue(invite.attendee.name)}` : "";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Scout//Appel decouverte//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:${singleLine(invite.uid)}`,
    `SEQUENCE:${invite.sequence}`,
    `DTSTAMP:${formatUtc(invite.stamp)}`,
    `DTSTART:${formatUtc(invite.start)}`,
    `DTEND:${formatUtc(invite.end)}`,
    `SUMMARY:${escapeText(invite.summary)}`,
    invite.description ? `DESCRIPTION:${escapeText(invite.description)}` : null,
    invite.location ? `LOCATION:${escapeText(invite.location)}` : null,
    invite.url ? `URL:${singleLine(invite.url)}` : null,
    `ORGANIZER;CN=${paramValue(invite.organizer.name)}:mailto:${singleLine(invite.organizer.email)}`,
    `ATTENDEE${attendeeCn};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${singleLine(invite.attendee.email)}`,
    "STATUS:CONFIRMED",
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter((line): line is string => line !== null);
  return lines.map(foldLine).join(CRLF) + CRLF;
}
