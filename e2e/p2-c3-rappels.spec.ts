import { expect, test } from "vitest";
import { consultant } from "@/config/consultant";
import { calBookingLinks } from "@/lib/cal/links";
import { formatParisTime } from "@/lib/dates";
import { book, DAY, HOUR } from "./support/cal";
import { emailsOf, inquiry } from "./support/db";
import { remindersStarted } from "./support/flows";
import { links, nthMail, unsubscribeLink } from "./support/mailpit";
import { holdsUntil } from "./support/wait";

/**
 * P2-C3 : rappel à début − 24 h (absent si réservé moins de 24 h avant) et à
 * début − 1 h avec le lien visio. Créneaux choisis pour que le rappel tombe
 * environ 90 s après la réservation.
 */

const LEAD = 90_000;

test.concurrent("la veille : rappel avec les liens Cal.com « décaler » et « annuler »", async () => {
  const sent = await book({ fixture: "qualified", startIn: DAY + LEAD });
  const booking = await remindersStarted(sent.uid);

  const reminder = await nthMail(sent.email, 1, LEAD + 60_000);
  expect(reminder.Subject).toMatch(new RegExp(`^Rappel : ${consultant.meetingTitle} le `));
  expect(Date.now()).toBeGreaterThanOrEqual(sent.startAt.getTime() - DAY);
  const calLinks = calBookingLinks(sent.uid, consultant.bookingUrl);
  expect(links(reminder)).toEqual(expect.arrayContaining([calLinks.reschedule, calLinks.cancel]));
  await unsubscribeLink(reminder);

  const { prospect_id: prospectId } = await inquiry(booking.inquiry_id);
  await holdsUntil("un seul rappel de la veille", new Date(Date.now() + 5_000), async () => {
    const emails = await emailsOf(prospectId);
    return emails.length === 1 && emails[0]!.kind === "reminder_day_before" && emails[0]!.status === "sent";
  });
});

test.concurrent("réservé moins de 24 h avant : pas de rappel la veille, rappel 1 h avant avec le lien de l'appel", async () => {
  const sent = await book({ fixture: "qualified", startIn: HOUR + LEAD });
  const booking = await remindersStarted(sent.uid);

  const reminder = await nthMail(sent.email, 1, LEAD + 60_000);
  expect(reminder.Subject).toBe(`${consultant.meetingTitle} à ${formatParisTime(sent.startAt)} : le lien de l'appel`);
  expect(Date.now()).toBeGreaterThanOrEqual(sent.startAt.getTime() - HOUR);
  expect(reminder.Text).toContain("Rejoindre l'appel");
  expect(links(reminder)).toContain(`https://app.cal.com/video/${encodeURIComponent(sent.uid)}`);
  await unsubscribeLink(reminder);

  const { prospect_id: prospectId } = await inquiry(booking.inquiry_id);
  expect((await emailsOf(prospectId)).map((row) => row.kind)).toEqual(["reminder_hour_before"]);
});
