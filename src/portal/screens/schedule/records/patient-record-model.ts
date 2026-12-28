import type { PatientVisit } from "@/domains/patients/contract";
import type { FullRecord } from "@/domains/requests/contract/record";
import { shortName } from "@/domains/scheduling/hours";
import {
  calendarFormat,
  cardDay,
  monthDay,
  monthDayYear,
  practiceDate,
  practiceTime,
  timeRange,
} from "@/platform/time/week-calendar";
import { originLabel } from "@/portal/parts/request-record/record-sections";

/* What the Schedule's patient record (issue #356) says: its visits in
   two groups, each visit's one line and the word on its right, the line
   under the name that says where the patient stands, and how they came
   to the practice. Pure, so the sheet and its specs read the same words. */

export interface VisitGroups {
  /** Today and later, soonest first. */
  readonly upcoming: readonly PatientVisit[];
  /** Before today, latest first. */
  readonly earlier: readonly PatientVisit[];
}

/** The visits split at the start of the practice's today. */
export function visitGroups(
  visits: readonly PatientVisit[],
  today: string = practiceDate(new Date()),
): VisitGroups {
  const upcoming: PatientVisit[] = [];
  const earlier: PatientVisit[] = [];
  for (const visit of visits) {
    if (visitDate(visit) >= today) upcoming.push(visit);
    else earlier.push(visit);
  }
  upcoming.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  earlier.sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  return { upcoming, earlier };
}

/** True when the visit is on the practice's today. */
export function isToday(
  visit: Readonly<PatientVisit>,
  today: string = practiceDate(new Date()),
): boolean {
  return visitDate(visit) === today;
}

/** "Today", else "Tue, Oct 20". */
function visitDay(visit: Readonly<PatientVisit>, today: string): string {
  return isToday(visit, today) ? "Today" : cardDay(visit.startsAt);
}

/** The visit's practice date, the day the schedule moves to. */
export function visitDate(visit: Readonly<PatientVisit>): string {
  return practiceDate(new Date(visit.startsAt));
}

/** "Today · 11:00 AM – 12:00 PM", "Tue, Oct 20 · 9:00 – 10:00 AM". */
export function visitWhen(
  visit: Readonly<PatientVisit>,
  today: string = practiceDate(new Date()),
): string {
  return `${visitDay(visit, today)} · ${timeRange(visit.startsAt, visit.endsAt)}`;
}

/** "Today, 11:00 AM with Dr. Awad · Tampa": the patient's next visit, under the name. */
export function nextVisit(
  visit: Readonly<PatientVisit>,
  today: string = practiceDate(new Date()),
): string {
  return `${visitDay(visit, today)}, ${practiceTime(visit.startsAt)} with ${shortName(visit.providerName)} · ${visit.locationName}`;
}

/** "Dr. Amir Awad · Tampa · Follow-up". */
export function visitWith(visit: Readonly<PatientVisit>): string {
  return `${visit.providerName} · ${visit.locationName} · ${visit.appointmentTypeName}`;
}

const VISIT_WORD = {
  scheduled: "Booked",
  checked_in: "Checked in",
  completed: "Done",
  no_show: "No-show",
  cancelled: "Cancelled",
} as const satisfies Record<PatientVisit["status"], string>;

/** The word on a visit's right; today's visit offers its place on the schedule instead. */
export function visitWord(
  visit: Readonly<PatientVisit>,
  today: string = practiceDate(new Date()),
): string | null {
  return isToday(visit, today) ? null : VISIT_WORD[visit.status];
}

/** "Not booked yet. Prefers either office, any time." — the request
    record's appointments, from the line's "Either office · Any time". */
export function notBookedText(pref: string): string {
  const [place = "", time = ""] = pref.split(" · ");
  const office = place === "Either office" ? "either office" : place;
  return `Not booked yet. Prefers ${office}, ${time.toLowerCase()}.`;
}

/** "Website request · Aug 10 · booked the same day". */
export function cameToUs(record: FullRecord): string {
  const origin = originLabel(record);
  const parts = [
    origin === "Website form" ? "Website request" : origin === "Not recorded" ? "Request" : origin,
    monthDay(record.createdAt),
  ];
  if (record.bookingConfirmedAt !== null) {
    const sameDay = practiceDate(record.bookingConfirmedAt) === practiceDate(record.createdAt);
    parts.push(sameDay ? "booked the same day" : `booked ${monthDay(record.bookingConfirmedAt)}`);
  }
  return parts.join(" · ");
}

/** "Sep 3, 2026": when the patient joined the portal. */
export const sinceLabel = monthDayYear;

/** "May 4, 1961" from a stored calendar date (a date, not an instant). */
export const dateLabel = calendarFormat({ month: "short", day: "numeric", year: "numeric" });

/** A stored date of birth, or that there is none. */
export function birthLabel(date: string | null): string {
  return date === null ? "Not recorded" : dateLabel(date);
}
