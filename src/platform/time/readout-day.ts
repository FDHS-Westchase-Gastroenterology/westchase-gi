const READOUT_DAY = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** "Thu, Sep 17" for a practice-local YYYY-MM-DD. */
export function readoutDay(day: string): string {
  return READOUT_DAY.format(new Date(`${day}T12:00:00Z`));
}
