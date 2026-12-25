import { practiceInstant } from "./time";
import { addDays, noon, practiceDate } from "./week-calendar";

// Practice-local business context for appointment-request timestamps.
// The staff shell reads time the way the front desk does — "since
// Yesterday", "since Friday" — not as raw durations.

export type FollowUpChoice =
  | { kind: "this_afternoon" }
  | { kind: "tomorrow_morning" }
  | { kind: "friday" }
  | { kind: "day"; date: string }; // "YYYY-MM-DD", practice-local calendar day

/** The practice's date for an instant, counted in days, so two dates subtract. */
export function practiceDayNumber(date: Date): number {
  return Math.round(Date.parse(`${practiceDate(date)}T00:00:00Z`) / 86_400_000);
}

/** The instant of a practice-local time on a calendar day, as a timestamptz; null for no such day. */
function at(day: string, time: string): string | null {
  return practiceInstant(day, time)?.toISOString() ?? null;
}

/** Days from `today` to the Friday after it: on a Friday, the next one. */
function daysUntilComingFriday(today: string): number {
  const delta = (5 - noon(today).getUTCDay() + 7) % 7;
  return delta === 0 ? 7 : delta;
}

/**
 * Resolve a staff "call again" chip to an absolute timestamptz.
 * Returns null for unknown kinds, malformed dates, past days, or >90 days out.
 */
export function resolveFollowUpAt(
  choice: Readonly<FollowUpChoice>,
  now: Date = new Date(),
): string | null {
  const today = practiceDate(now);
  switch (choice.kind) {
    case "this_afternoon":
      return at(today, "13:00");
    case "tomorrow_morning":
      return at(addDays(today, 1), "09:00");
    case "friday":
      return at(addDays(today, daysUntilComingFriday(today)), "09:00");
    case "day":
      // A day that is no real date has no instant; a real one is YYYY-MM-DD, which compares as text.
      return choice.date < today || choice.date > addDays(today, 90)
        ? null
        : at(choice.date, "09:00");
    default:
      return null;
  }
}

// The instant a silent touched row becomes attention again: 8:00 AM, the
// Start of the business morning, on the last business day before the
// Practice's today. Tuesday through Saturday read the day before; Sunday
// And Monday read Friday.
export function previousBusinessMorningBoundary(now: Date = new Date()): Date {
  let day = practiceDate(now);
  for (;;) {
    day = addDays(day, -1);
    const weekday = noon(day).getUTCDay();
    const morning = weekday === 0 || weekday === 6 ? null : practiceInstant(day, "08:00");
    if (morning !== null) return morning;
  }
}
