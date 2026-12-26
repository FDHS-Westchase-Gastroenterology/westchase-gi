/* The record card's wall clock: zero-padded HH:MM times and the labels staff
   read them as. */

import { appointmentTimeSchema } from "./time";

const CLOCK = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "UTC",
});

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
