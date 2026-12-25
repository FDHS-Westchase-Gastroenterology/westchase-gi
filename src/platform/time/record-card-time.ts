/* The record card's wall clock: zero-padded HH:MM times, staff-facing labels,
   and the hour/minute/half-of-day wheels the picker reads them through. */

import { appointmentTimeSchema } from "./time";

export interface TimeParts {
  readonly hour: string;
  readonly minute: string;
  readonly meridiem: string;
}

const NO_TIME_PARTS: TimeParts = { hour: "", minute: "", meridiem: "" };

const CLOCK = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "UTC",
});

/** Both halves of the day, in the order the day runs. */
export const MERIDIEMS: readonly string[] = ["AM", "PM"];
const HOURS: readonly string[] = ["12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"];
const MINUTES: readonly string[] = Array.from({ length: 60 }, (_, m) => String(m).padStart(2, "0"));

/** A time on the clock; zero-padded HH:MM compares as text. */
export function timeWithinDay(time: string): boolean {
  return appointmentTimeSchema.safeParse(time).success;
}

/** The clock a staff member reads: 08:00 becomes 8:00 AM. */
export function clockLabel(time: string): string {
  return CLOCK.format(
    new Date(Date.UTC(2000, 0, 1, Number(time.slice(0, 2)), Number(time.slice(3, 5)))),
  );
}

/** The parts a chosen time reads as; an unset time has none. */
export function timeParts(time: string): TimeParts {
  if (!timeWithinDay(time)) return NO_TIME_PARTS;
  const hour = Number(time.slice(0, 2));
  return {
    hour: String(hour % 12 === 0 ? 12 : hour % 12),
    minute: time.slice(3, 5),
    meridiem: hour < 12 ? "AM" : "PM",
  };
}

/** The hours on the clock, narrowed once a half of the day is chosen. */
export function hourOptions(meridiem: string): readonly string[] {
  return meridiem === "" || MERIDIEMS.includes(meridiem) ? HOURS : [];
}

/** The minutes inside the chosen hour. */
export function minuteOptions(meridiem: string, hour: string): readonly string[] {
  return (meridiem === "" || MERIDIEMS.includes(meridiem)) && (hour === "" || HOURS.includes(hour))
    ? MINUTES
    : [];
}

/** The three parts as a time, or nothing while they are incomplete. */
export function joinTime(parts: Readonly<TimeParts>): string {
  if (
    !HOURS.includes(parts.hour) ||
    !MINUTES.includes(parts.minute) ||
    !MERIDIEMS.includes(parts.meridiem)
  ) {
    return "";
  }
  const hour = (Number(parts.hour) % 12) + (parts.meridiem === "PM" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${parts.minute}`;
}
