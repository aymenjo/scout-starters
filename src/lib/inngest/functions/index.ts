import { bookingChanged } from "./booking-changed";
import { bookingReminders } from "./booking-reminders";
import { optOutNotice } from "./opt-out-notice";
import { reconcileInquiry } from "./reconcile-inquiry";
import { reviewTimer } from "./review-timer";
import { telegramSetupFunction } from "./telegram-setup";
import { triageBooking } from "./triage-booking";

/** Fonctions Inngest servies par /api/inngest. */
export const functions = [
  triageBooking,
  bookingChanged,
  reconcileInquiry,
  reviewTimer,
  bookingReminders,
  optOutNotice,
  telegramSetupFunction,
];
