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
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { classed, classedTag } from "./classed";

/*
 * A month of days, on the ui-sdk Calendar: the booking month (issue #344)
 * and the Schedule's month (issue #343) compose these parts themselves; a
 * day, a range or a run of days off is picked with calendar-pickers.tsx.
 * Dates are the practice's own YYYY-MM-DD strings in and out, so no
 * consumer holds a browser-zone Date, and `today` comes from the caller so
 * the server and the browser mark the same day.
 *
 * A day is its table cell: the cell is what takes focus, the press and the
 * state attributes. What is drawn is the face inside it, so a surface can
 * paint a disc smaller than the target (booking.css) by the cell's state.
 * A surface restyles the parts through its own class on the root and their
 * data-slots. Motion names its properties: fill, ink, ring and the 1px
 * press, at the micro duration on the exit curve.
 */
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

const stepClasses = [
  "inline-flex size-(--cell-size) shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding p-0",
  "outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
  "hover:bg-muted hover:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
  "transition-[color,background-color,border-color,box-shadow,transform]",
  "duration-(--motion-micro-duration) ease-(--motion-exit) active:translate-y-px",
  "[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 rtl:[&_svg]:rotate-180",
];

/** The month's name between its two steps. */
function CalendarHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="calendar-header"
      className={cn("flex w-full items-center justify-between gap-1", className)}
      {...props}
    >
      <CalendarPrevious className={cn(stepClasses)}>
        <ChevronLeftIcon aria-hidden="true" />
      </CalendarPrevious>
      <CalendarHeading className="text-sm font-medium text-inherit select-none" />
      <CalendarNext className={cn(stepClasses)}>
        <ChevronRightIcon aria-hidden="true" />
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
        /* A range's band runs from one end's face to the other's. */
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

/** What a day's cell draws, painted by the cell's state. */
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
