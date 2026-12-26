/** The first and last days a calendar lets someone pick (YYYY-MM-DD). */
export interface CalendarBounds {
  readonly min?: string;
  readonly max?: string;
}

/** Whether a day sits in a month the bounds rule out whole. The grid leaves
    it blank at its edges rather than showing a month no one can open. */
export function isBeyondBounds(date: string, { min, max }: CalendarBounds): boolean {
  const month = date.slice(0, 7);
  return (
    (min !== undefined && month < min.slice(0, 7)) || (max !== undefined && month > max.slice(0, 7))
  );
}

/** Where a popover that opens on a calendar puts the keyboard: the day that
    holds the grid's tab stop. */
export const CALENDAR_DAY_FOCUS = '[data-slot="calendar-day"][tabindex="0"]';
