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
import { isBeyondBounds } from "./controllers";
import type { CalendarBounds } from "./controllers";

/* Three pickers over Calendar: a day, a range, and a draggable run of whole days.
   Every date is a practice-local YYYY-MM-DD string and "" is nothing picked. */

const monthOf = (day: string, today: string) => (day === "" ? today : day).slice(0, 7);
const rangeOf = (from: string, to: string): [string, string] | null =>
  from === "" ? null : [from, to === "" ? from : to];
const isRange = (value: CalendarValue): value is [string, string] =>
  Array.isArray(value) && value.length === 2;

function dayAt(target: EventTarget): string | null {
  if (!(target instanceof Element)) return null;
  return (
    target.closest<HTMLElement>('[data-slot="calendar-day"]:not([data-disabled])')?.dataset.value ??
    null
  );
}

function Month({
  bounds,
  tinted = false,
  struck = [],
}: Readonly<{ bounds: CalendarBounds; tinted?: boolean; struck?: readonly string[] }>) {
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

export function RangeCalendar({
  className,
  from,
  to,
  today,
  max,
  takeFocus = false,
  onChange,
}: Readonly<{
  className?: string;
  from: string;
  to: string;
  today: string;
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
      defaultMonth={monthOf(from, today)}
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

export function SpanCalendar({
  className,
  from,
  to,
  today,
  off,
  onChange,
}: Readonly<{
  className?: string;
  from: string;
  to: string;
  today: string;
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
      defaultMonth={monthOf(from, today)}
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

export function DayCalendar({
  className,
  day,
  today,
  max,
  disabled,
  onChange,
}: Readonly<{
  className?: string;
  day: string;
  today: string;
  max: string;
  disabled: boolean;
  onChange: (day: string) => void;
}>) {
  const [month, setMonth] = useState(() => monthOf(day, today));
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
