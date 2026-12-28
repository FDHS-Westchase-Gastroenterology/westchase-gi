import type { RequestLocation } from "@/domains/practice/request-locations";
import { locales } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import { practiceDayNumber } from "@/platform/time/business-time";
import { fullDay, practiceFormat, practiceMinute } from "@/platform/time/week-calendar";

import type { RequestTime } from "./intake";
import { presentationStatus } from "./workflow";
import type {
  ClosureReason,
  ContactCompletionResult,
  ContactOutcome,
  RequestState,
  RequestStatus,
} from "./workflow";

export const STATUS_LABELS = {
  new: "New",
  contacted: "Contacted",
  scheduled: "Scheduled",
  closed: "Closed",
} as const satisfies Record<RequestStatus, string>;

/** The staff-facing word for a durable state: `booked` reads as Scheduled (spec §2). */
export function stateLabel(state: RequestState): string {
  return STATUS_LABELS[presentationStatus(state)];
}

/** Contact-attempt outcomes in front-desk past tense (Request history). */
export const CONTACT_OUTCOME_LABELS = {
  reached_follow_up: "Reached the patient — follow-up needed",
  voicemail: "Left a voicemail",
  no_answer: "No answer",
} as const satisfies Record<ContactOutcome, string>;

export const CONTACT_COMPLETION_LABELS = {
  reached: "Reached the patient",
  voicemail: "Left a voicemail",
  no_answer: "No answer",
} as const satisfies Record<ContactCompletionResult, string>;

/** Typed unbooked closure reasons in front-desk language. */
export const CLOSURE_REASON_LABELS = {
  not_actionable: "duplicate or not actionable",
  wont_schedule: "patient won't schedule",
  no_further_contact: "no further contact needed",
} as const satisfies Record<ClosureReason, string>;

const digitsOf = (value: string) => value.replace(/\D/gu, "");

/* Phone numbers are stored as submitted, so presentation belongs here rather
   than in each surface. Every staff surface reads a number the same way and
   dials it the same way. */
export function formatPhoneForDisplay(value: string): string {
  const trimmed = value.trim();
  const digits = digitsOf(trimmed);
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return trimmed;
}

/* A dialable href. Most dialers tolerate punctuation, but a phone on a staff
   surface exists to be tapped once and connect. */
export function telHref(phone: string): string {
  const digits = digitsOf(phone);
  if (digits.length === 10) return `tel:+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `tel:+${digits}`;
  return `tel:${digits}`;
}

// Practice-local time: front desk staff read these in Tampa.
const DATE_TIME_BASE = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
} as const;
const dateTime = practiceFormat(DATE_TIME_BASE);
const dateTimeWithYear = practiceFormat({ year: "numeric", ...DATE_TIME_BASE });

export function formatReceived(iso: string, withYear = false): string {
  return (withYear ? dateTimeWithYear : dateTime)(iso);
}

/* The choice words, as the Add sheet's segmented controls offer them
   beside their "Office" and "Time" labels. The list and the printed page
   read the same words with the noun the label would have given them. */
export const LOCATION_CHOICES = {
  any: "Either",
  tampa: "Tampa",
  lutz: "Lutz",
} as const satisfies Record<RequestLocation, string>;

export const TIME_CHOICES = {
  any: "Any",
  morning: "Morning",
  afternoon: "Afternoon",
} as const satisfies Record<RequestTime, string>;

export const LOCATION_LABELS = {
  ...LOCATION_CHOICES,
  any: `${LOCATION_CHOICES.any} office`,
} as const satisfies Record<RequestLocation, string>;

export const TIME_LABELS = {
  ...TIME_CHOICES,
  any: `${TIME_CHOICES.any} time`,
} as const satisfies Record<RequestTime, string>;

const LOCALE_LABELS = {
  en: "English",
  es: "Spanish",
  vi: "Vietnamese",
  ko: "Korean",
  ar: "Arabic",
} as const satisfies Record<Locale, string>;

export function localeLabel(locale: string): string {
  const known = locales.find((value) => value === locale);
  return known === undefined ? locale : LOCALE_LABELS[known];
}

// Call-outcome vocabulary in front-desk language. Past-tense lines for
// Request activity, keyed by the RPC outcome ids.
export const OUTCOME_HISTORY_LABELS = {
  booked: "Appointment booked",
  reached_follow_up: "Reached the patient — follow-up needed",
  voicemail: "Left a voicemail",
  no_answer: "No answer",
  wont_schedule: "Patient won't schedule",
  not_actionable: "Duplicate or not actionable",
  scheduled_transferred: "Finished — appointment booked",
} as const;

// A callback date in the front desk's practice-local phrasing:
// "Friday, August 1 morning" (9:00 ET) / "Friday, August 1 afternoon" (1:00 ET).
function halfOfDay(iso: string): string {
  return practiceMinute(iso) < 12 * 60 ? "morning" : "afternoon";
}

export function followUpWhenLabel(iso: string): string {
  return `${fullDay(iso)} ${halfOfDay(iso)}`;
}

// Compact practice-local label for queue hints: "this morning",
// "tomorrow morning", "Friday morning", or "August 8".
const shortWeekday = practiceFormat({ weekday: "long" });
const shortMonthDay = practiceFormat({ month: "long", day: "numeric" });

export function followUpShortLabel(iso: string, now: Date = new Date()): string {
  const part = halfOfDay(iso);
  const dayDiff = practiceDayNumber(new Date(iso)) - practiceDayNumber(now);
  if (dayDiff <= 0) return `this ${part}`;
  if (dayDiff === 1) return `tomorrow ${part}`;
  if (dayDiff <= 6) return `${shortWeekday(iso)} ${part}`;
  return shortMonthDay(iso);
}
