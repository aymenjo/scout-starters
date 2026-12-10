import { bookingAttendance } from "./booking-attendance";
import { bookingBrief } from "./booking-brief";
import { bookingChanged } from "./booking-changed";
import { bookingReminders } from "./booking-reminders";
import { optOutNotice } from "./opt-out-notice";
import { reconcileInquiry } from "./reconcile-inquiry";
import { reviewTimer } from "./review-timer";
import { screenForm } from "./screen-form";
import { telegramSetupFunction } from "./telegram-setup";
import { triageBooking } from "./triage-booking";
import { weeklyRecap } from "./weekly-recap";

/** Fonctions Inngest servies par /api/inngest. */
export const functions = [
  triageBooking,
  screenForm,
  bookingChanged,
  reconcileInquiry,
  reviewTimer,
  bookingReminders,
  bookingBrief,
  bookingAttendance,
  optOutNotice,
  telegramSetupFunction,
  weeklyRecap,
];
