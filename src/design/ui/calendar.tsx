"use client";

import {
  Calendar as CalendarPrimitive,
  CalendarDay as CalendarDayPrimitive,
  CalendarGrid as CalendarGridPrimitive,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday as CalendarWeekdayPrimitive,
  CalendarWeekdays as CalendarWeekdaysPrimitive,
  CalendarWeeks as CalendarWeeksPrimitive,
} from "@ui-sdk/react/calendar";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { ChevronLeft, ChevronRight } from "@/design/icons";

import { classed, classedTag } from "./classed";

/* Month grid built on ui-sdk Calendar. Dates are practice-local YYYY-MM-DD strings. */

export interface CalendarBounds {
  readonly min?: string;
  readonly max?: string;
}

/** Whether a day sits in a month the bounds rule out whole. */
export function isBeyondBounds(date: string, { min, max }: CalendarBounds): boolean {
  const month = date.slice(0, 7);
  return (
    (min !== undefined && month < min.slice(0, 7)) || (max !== undefined && month > max.slice(0, 7))
  );
}

/** Selector for the day cell holding the calendar grid's tab stop. */
export const CALENDAR_DAY_FOCUS = '[data-slot="calendar-day"][tabindex="0"]';

function Calendar({ className, ...props }: ComponentProps<typeof CalendarPrimitive>) {
  return (
    <CalendarPrimitive
      weekStartsOn={0}
      weekdayFormat="two-letter"
      className={cn(
        "isolate w-fit bg-background p-2 [--cell-radius:var(--radius-md)] [--cell-size:--spacing(7)]",
        "in-data-[slot=card-content]:bg-transparent in-data-[slot=popover-content]:bg-transparent",
        className,
      )}
      {...props}
    />
  );
}

const stepClasses = cn(
  "inline-flex size-(--cell-size) shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding p-0",
  "outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
  "hover:bg-muted hover:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
  "transition-[color,background-color,border-color,box-shadow,transform]",
  "duration-(--motion-micro-duration) ease-(--motion-exit) active:translate-y-px",
  "[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 rtl:[&_svg]:rotate-180",
);

function CalendarHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="calendar-header"
      className={cn("flex w-full items-center justify-between gap-1", className)}
      {...props}
    >
      <CalendarPrevious className={stepClasses}>
        <ChevronLeft />
      </CalendarPrevious>
      <CalendarHeading className="text-sm font-medium text-inherit select-none" />
      <CalendarNext className={stepClasses}>
        <ChevronRight />
      </CalendarNext>
    </div>
  );
}

const CalendarGrid = classed(CalendarGridPrimitive, "mt-4 w-full border-collapse");

function CalendarWeekdays({
  className,
  children,
  ...props
}: ComponentProps<typeof CalendarWeekdaysPrimitive>) {
  return (
    <CalendarWeekdaysPrimitive className={cn("[&>tr]:flex", className)} {...props}>
      {children ?? ((weekday) => <CalendarWeekday key={weekday} index={weekday} />)}
    </CalendarWeekdaysPrimitive>
  );
}

const CalendarWeekday = classed(
  CalendarWeekdayPrimitive,
  "flex-1 rounded-(--cell-radius) text-[0.8rem] font-normal text-muted-foreground select-none",
);

function CalendarWeeks({
  className,
  children,
  ...props
}: ComponentProps<typeof CalendarWeeksPrimitive>) {
  return (
    <CalendarWeeksPrimitive
      className={cn("[&>tr]:mt-2 [&>tr]:flex [&>tr]:w-full", className)}
      {...props}
    >
      {children ?? ((cell) => <CalendarDay key={cell.date} value={cell.date} />)}
    </CalendarWeeksPrimitive>
  );
}

function CalendarDay({
  className,
  children,
  ...props
}: ComponentProps<typeof CalendarDayPrimitive>) {
  return (
    <CalendarDayPrimitive
      className={cn(
        "group/day relative aspect-square h-full w-full rounded-(--cell-radius) p-0 text-center outline-none select-none",
        "data-disabled:text-muted-foreground data-disabled:opacity-50 data-outside:text-muted-foreground",
        "data-range-end:isolate data-range-start:isolate",
        "data-range-start:not-data-range-end:rounded-r-none data-range-start:not-data-range-end:bg-muted",
        "data-range-end:not-data-range-start:rounded-l-none data-range-end:not-data-range-start:bg-muted",
        className,
      )}
      {...props}
    >
      {children ?? ((day) => <CalendarDayFace>{day.label}</CalendarDayFace>)}
    </CalendarDayPrimitive>
  );
}

const CalendarDayFace = classedTag("span", "calendar-day-face", [
  "relative isolate z-10 flex aspect-square w-full min-w-(--cell-size) flex-col items-center justify-center gap-1 rounded-lg bg-clip-padding text-sm leading-none font-normal whitespace-nowrap",
  "transition-[color,background-color,border-color,box-shadow,transform]",
  "duration-(--motion-micro-duration) ease-(--motion-exit) group-active/day:translate-y-px",
  "group-focus-visible/day:ring-3 group-focus-visible/day:ring-ring/50",
  "group-data-disabled/day:pointer-events-none group-data-disabled/day:opacity-50",
  "group-not-data-disabled/day:group-not-data-selected/day:group-hover/day:bg-muted",
  "group-not-data-range-middle/day:group-data-selected/day:bg-primary",
  "group-not-data-range-middle/day:group-data-selected/day:text-primary-foreground",
  "group-data-range-start/day:rounded-(--cell-radius) group-data-range-end/day:rounded-(--cell-radius)",
  "group-data-range-middle/day:rounded-none group-data-range-middle/day:bg-muted group-data-range-middle/day:text-foreground",
  "group-first/day:group-data-range-middle/day:rounded-l-(--cell-radius)",
  "group-last/day:group-data-range-middle/day:rounded-r-(--cell-radius)",
]);

export {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeader,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
};
