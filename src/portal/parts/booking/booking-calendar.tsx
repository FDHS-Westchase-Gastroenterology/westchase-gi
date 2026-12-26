"use client";

import type { ReactNode } from "react";

import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeader,
  CalendarWeekdays,
  CalendarWeeks,
} from "@/design/ui/calendar";
import { isBeyondBounds } from "@/design/ui/calendar-bounds";
import { Popover, PopoverTrigger } from "@/design/ui/popover";
import type { MonthAvailability } from "@/domains/scheduling/contract/read-contracts";

import { DayPopup } from "./booking-day-popover";
import type { DayPopover, DayPopupActions } from "./booking-day-popover";
import { dayAccessibleName, dayIsOpen, dayOf } from "./card-booking-model";
import type { TakenTime } from "./card-booking-model";
import type { CardMonthStatus } from "./use-record-booking";

import "./booking.css";

/* The record card's month when a linked patient is being booked (issue
   #344; Figma Ypf9ohpRcGWF5C9T9bSvWW, sections 09d–09f). Every day with an
   open start wears a mint disc; a day not read yet looks exactly like a
   day with nothing open, so the month never shows a spinner. A day's
   popover stands beside the card with its arrow on the day's row, never
   over the month (HIG Popovers: the arrow points at its source, and it
   does not cover it):

   - A pointer resting on a day opens it, and resting on another day moves
     it there; crossing days on the way to the popover leaves it where it
     is, and leaving for elsewhere closes it.
   - Keyboard focus on a day opens it at once, with no transition, and it
     follows focus through the grid; Tab moves into its times, Escape
     closes it and leaves focus on the day. Enter picks the day and keeps
     its popover up.
   - A tap opens it; the day's hit area is 44px round a 34px disc.

   One popover serves every day through a controller, so there is never more
   than one open (booking-day-popover.tsx). */

/* One day of the month. Its cell is its popover's trigger; a day before
   today, another month's and every day of a locked card is only drawn. */
function BookingDay({
  date,
  inert,
  blank,
  availability,
  popover,
}: Readonly<{
  date: string;
  inert: boolean;
  /** In a month that can't be opened. */
  blank: boolean;
  availability: MonthAvailability | null;
  popover: DayPopover;
}>) {
  const read = dayOf(availability, date);
  const name = dayAccessibleName(date, read);
  const face = ({ label }: Readonly<{ label: string }>): ReactNode => (
    <span data-slot="calendar-day-face">
      <span className="wgi-day-number">{label}</span>
    </span>
  );
  if (inert)
    return (
      <CalendarDay value={date} aria-label={name} className={blank ? "invisible" : undefined}>
        {face}
      </CalendarDay>
    );
  return (
    <PopoverTrigger
      controller={popover.controller}
      payload={{ date }}
      id={popover.idFor(date)}
      aria-label={name}
      data-open-times={dayIsOpen(read) || undefined}
      onFocus={popover.focus.onFocus}
      render={<CalendarDay value={date}>{face}</CalendarDay>}
    />
  );
}

/* A pointer resting on a day opens its popover, which outlasts a pointer
   that left for elsewhere long enough to come back (Figma 09f). */
const DAY_REST_MS = 250;
const DAY_LEAVE_MS = 150;

export function BookingCalendar({
  month,
  day,
  today,
  last,
  availability,
  status,
  taken,
  locked,
  popover,
  onMonth,
  onDay,
  actions,
}: Readonly<{
  /** YYYY-MM on screen. */
  month: string;
  /** The picked day, or "". */
  day: string;
  /** Practice-local today and the last bookable day (YYYY-MM-DD). */
  today: string;
  last: string;
  availability: MonthAvailability | null;
  status: CardMonthStatus;
  taken: TakenTime | null;
  locked: boolean;
  popover: DayPopover;
  onMonth: (month: string) => void;
  onDay: (day: string) => void;
  actions: DayPopupActions;
}>) {
  return (
    <>
      <div className="wgi-booking-month">
        <Calendar
          className="wgi-editor-cal wgi-booking-cal"
          fixedWeeks
          today={today}
          min={today}
          max={last}
          unavailable={(date) => !date.startsWith(month)}
          disabled={locked}
          month={month}
          onMonthChange={(next) => {
            popover.close();
            onMonth(next);
          }}
          value={day === "" ? null : day}
          onValueChange={(value, details) => {
            /* Focus reaching a day presses it for its popover alone. */
            if (popover.focus.pressing()) details.cancel();
            else if (typeof value === "string") onDay(value);
          }}
        >
          <CalendarHeader />
          <CalendarGrid>
            <CalendarWeekdays />
            <CalendarWeeks>
              {({ date, outside }) => (
                <BookingDay
                  key={date}
                  date={date}
                  inert={locked || outside || date < today || date > last}
                  blank={isBeyondBounds(date, { min: today, max: last })}
                  availability={availability}
                  popover={popover}
                />
              )}
            </CalendarWeeks>
          </CalendarGrid>
        </Calendar>
      </div>
      <Popover
        controller={popover.controller}
        openOnHover
        delay={DAY_REST_MS}
        closeDelay={DAY_LEAVE_MS}
      >
        <DayPopup
          availability={availability}
          status={status}
          taken={taken}
          popover={popover}
          actions={actions}
        />
      </Popover>
    </>
  );
}
