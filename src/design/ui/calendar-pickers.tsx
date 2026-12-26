"use client";

import { createCalendarController } from "@ui-sdk/react/calendar";
import type { CalendarValue } from "@ui-sdk/react/calendar";
import { useEffect, useRef, useState } from "react";

import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeader,
  CalendarWeekdays,
  CalendarWeeks,
} from "./calendar";
import { isBeyondBounds } from "./calendar-bounds";
import type { CalendarBounds } from "./calendar-bounds";

/*
 * Three ways to pick from one month (calendar.tsx): a day, a range, and a
 * run of whole days taken off. Every date is a practice-local YYYY-MM-DD
 * string and "" is nothing picked.
 */

function Month({
  bounds,
  tinted = false,
  struck = [],
}: Readonly<{
  bounds: CalendarBounds;
  /** Whether today wears a tint. */
  tinted?: boolean;
  /** Days struck through by the surface (`is-off`). */
  struck?: readonly string[];
}>) {
  return (
    <>
      <CalendarHeader />
      <CalendarGrid>
        <CalendarWeekdays />
        <CalendarWeeks>
          {({ date }) => (
            <CalendarDay
              key={date}
              value={date}
              className={[
                isBeyondBounds(date, bounds) ? "invisible" : "",
                tinted ? "data-today:bg-muted data-today:text-foreground" : "",
                struck.includes(date) ? "is-off" : "",
              ].join(" ")}
            />
          )}
        </CalendarWeeks>
      </CalendarGrid>
    </>
  );
}

/* A range picker, for the Received editor and the Activity log's dates.
   The first press reports that one day, so the surface shows it at once,
   and the second reports both ends in order.

   `takeFocus` is for the Received editor, where the grid replaces the list
   the staff member just clicked in: the picked start, or today, takes the
   keyboard inside the open popover.

   The Activity log passes `max`, today: nothing is logged after it. */
function RangeCalendar({
  className,
  from,
  to,
  today,
  max,
  takeFocus = false,
  onChange,
}: Readonly<{
  /** The surface's class on the root (Home's `wgi-editor-cal`). */
  className?: string;
  from: string;
  to: string;
  /** Practice-local today, whose month opens when nothing is picked yet. */
  today: string;
  /** The last day that can be picked; none when omitted. */
  max?: string;
  takeFocus?: boolean;
  onChange: (from: string, to: string) => void;
}>) {
  const [controller] = useState(createCalendarController);
  const opening = useRef({ takeFocus, day: from === "" ? today : from });
  useEffect(() => {
    if (opening.current.takeFocus) controller.focus(opening.current.day);
  }, [controller]);

  return (
    <Calendar
      controller={controller}
      className={className}
      mode="range"
      today={today}
      max={max}
      defaultMonth={(from === "" ? today : from).slice(0, 7)}
      value={rangeOf(from, to)}
      onAnchorChange={(anchor) => {
        if (anchor !== null) onChange(anchor, anchor);
      }}
      onValueChange={(value) => {
        if (isRange(value)) onChange(value[0], value[1]);
      }}
    >
      <Month bounds={{ max }} tinted />
    </Calendar>
  );
}

function rangeOf(from: string, to: string): [string, string] | null {
  return from === "" ? null : [from, to === "" ? from : to];
}

function isRange(value: CalendarValue): value is [string, string] {
  return Array.isArray(value) && value.length === 2;
}

/** The day under a pointer that can be picked, as YYYY-MM-DD. */
function dayAt(target: EventTarget): string | null {
  if (!(target instanceof Element)) return null;
  const cell = target.closest<HTMLElement>('[data-slot="calendar-day"]:not([data-disabled])');
  return cell?.dataset.value ?? null;
}

/* A run of whole days taken off (issue #352, Figma St2: a provider's time
   off):
   - Press a start day, then an end day. The first press picks that one day
     and waits for the end; a press on or after it closes the run there; a
     press before it, or any press once the run is closed, starts over. One
     day alone is a valid run.
   - Or drag across the days: pressing a day and moving over others selects
     from the pressed day to the one under the pointer, either direction,
     and releasing ends it.
   - Days before today can't be picked, and the month can't page back past it.
   - Days in `off` (already taken) carry the `is-off` class, so the surface
     strikes them through; they stay pickable, because the server takes
     overlapping time off as one more row.
   The run is held here, not as the calendar's own unfinished range, so a
   drag never leaves one behind. */
function SpanCalendar({
  className,
  from,
  to,
  today,
  off,
  onChange,
}: Readonly<{
  /** The surface's class on the root. */
  className?: string;
  /** The run's first and last days, or "" when nothing is picked. */
  from: string;
  to: string;
  /** Practice-local today, the first day that can be picked. */
  today: string;
  /** Days already taken, struck through. */
  off: readonly string[];
  onChange: (from: string, to: string) => void;
}>) {
  const waiting = useRef(from !== "" && from === to);
  const pressed = useRef<string | null>(null);

  return (
    <Calendar
      className={className}
      mode="range"
      today={today}
      min={today}
      defaultMonth={(from === "" ? today : from).slice(0, 7)}
      value={rangeOf(from, to)}
      onAnchorChange={(day, details) => {
        details.cancel();
        if (day === null) return;
        const closes = waiting.current && from !== "" && day >= from;
        waiting.current = !closes;
        onChange(closes ? from : day, day);
      }}
      onPointerDown={(event) => {
        pressed.current = event.button === 0 ? dayAt(event.target) : null;
      }}
      onPointerOver={(event) => {
        const start = pressed.current;
        const day = dayAt(event.target);
        if (start === null || day === null || (event.buttons & 1) === 0) return;
        if (day === start && from === to) return;
        waiting.current = false;
        onChange(day < start ? day : start, day < start ? start : day);
      }}
      onPointerUp={() => {
        pressed.current = null;
      }}
    >
      <Month bounds={{ min: today }} tinted struck={off} />
    </Calendar>
  );
}

/* One day: the record card's return day, the week card's reschedule day and
   the day new hours start. Focus stays where the staff member left it, and
   the grid opens blank: no day is presumed, and today is only marked, so
   the one shaded cell is the one staff pressed. Every month is six rows
   tall, so the card keeps its height. The month follows a picked day (an
   outside day at the grid's edge opens its month) and otherwise stays where
   staff turned it; that sync is a during-render derivation, not an effect. */
function DayCalendar({
  className,
  day,
  today,
  max,
  disabled,
  onChange,
}: Readonly<{
  /** The surface's class on the root (Home's `wgi-editor-cal`). */
  className?: string;
  day: string;
  /** Practice-local today, the first day that can be picked. */
  today: string;
  /** The last day that can be picked. */
  max: string;
  disabled: boolean;
  onChange: (day: string) => void;
}>) {
  const [month, setMonth] = useState(() => (day === "" ? today : day).slice(0, 7));
  const [followedDay, setFollowedDay] = useState(day);
  if (day !== followedDay) {
    setFollowedDay(day);
    if (day !== "") setMonth(day.slice(0, 7));
  }

  return (
    <Calendar
      className={className}
      fixedWeeks
      today={today}
      min={today}
      max={max}
      month={month}
      onMonthChange={setMonth}
      disabled={disabled}
      value={day === "" ? null : day}
      onValueChange={(value) => {
        if (typeof value === "string") onChange(value);
      }}
    >
      <Month bounds={{ min: today, max }} />
    </Calendar>
  );
}

export { DayCalendar, RangeCalendar, SpanCalendar };
