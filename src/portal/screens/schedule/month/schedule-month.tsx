"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import type { CSSProperties } from "react";

import { createFocusPress } from "@/design/follow-focus";
import { ChevronRight } from "@/design/icons";
import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from "@/design/ui/calendar";
import { createCalendarController, createPopoverController } from "@/design/ui/controllers";
import type { PopoverController } from "@/design/ui/controllers";
import {
  Popover,
  PopoverArrow,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/design/ui/popover";
import { useWarmDelay } from "@/design/warm-delay";
import { noon, weekStartOf } from "@/platform/time/week-calendar";
import { dayHref, weekHref } from "@/portal/parts/shell/schedule-links";
import {
  ScheduleDateNav,
  ScheduleToolsWithShortcuts,
  usePendingSection,
} from "@/portal/screens/schedule/navigation/schedule-toolbar";

import type { DayPreview, ScheduleCell, ScheduleMonth } from "./schedule-model";

import "@/portal/screens/schedule/schedule.css";

/* The Schedule's month view (Figma Ypf9ohpRcGWF5C9T9bSvWW, section 08, S1;
   the day preview is H1, node 656:8201). Every practice day says how many
   visits it still has open, tinted deeper as it fills; past days say how
   many patients were seen, closed days are outlined and say nothing else.

   The month is ui/calendar, with each day's cell painted from the model
   (closed, past or future). It is one grid with one tab stop: the arrow
   keys move a day or a week, Home and End go to the ends of the week, and
   Page Up and Page Down go a month back or on, to the same day (the last
   day when that month is shorter). A key that leaves the month opens the
   next one with its day focused. A future day
   previews its providers in a popover beside it (HIG Popovers: the arrow
   points at its source and it never covers it):

   - A pointer resting on a day opens it after a short delay; once one is
     open, or just closed, the next day opens at once, so sweeping across
     a week is one gesture.
   - Keyboard focus on a day opens it at once and it follows focus; the
     day keeps focus, and Escape or focus leaving the month closes it.
   - A click on a day, or Return or Space on the focused one, opens it in
     the day view (issue #351); the preview's "Open day" does the same
     for a pointer resting there.

   One popover serves every day through a controller, so there is never more
   than one open. */

/* How long a pointer rests on a day before its preview opens. */
const PREVIEW_REST_MS = 400;

function PreviewDetail({ preview }: Readonly<{ preview: DayPreview }>) {
  return (
    <>
      <PopoverArrow className="wgi-day-preview-arrow" />
      <header className="wgi-day-preview-head">
        <PopoverTitle className="wgi-day-preview-title">{preview.heading}</PopoverTitle>
        <p className="wgi-day-preview-summary">{preview.summary}</p>
      </header>
      <ul className="wgi-day-preview-providers">
        {preview.providers.map((provider) => (
          <li key={provider.id} className="wgi-day-preview-provider">
            <div className="wgi-day-preview-line">
              <p className="wgi-day-preview-who">
                <span className="wgi-day-preview-name">{provider.name}</span>
                {provider.locations === "" ? null : (
                  <span className="wgi-day-preview-where">{provider.locations}</span>
                )}
              </p>
              <span className="wgi-day-preview-status" data-full={provider.full || undefined}>
                {provider.status}
              </span>
            </div>
            {provider.times === "" ? null : (
              <p className="wgi-day-preview-times">{provider.times}</p>
            )}
          </li>
        ))}
      </ul>
      <Link href={preview.href} className="wgi-day-preview-open">
        Open day
        <ChevronRight width={16} height={16} aria-hidden="true" />
      </Link>
    </>
  );
}

function CellBody({ cell, narrow }: Readonly<{ cell: ScheduleCell; narrow: boolean }>) {
  if (cell.kind === "blank") return null;
  return (
    <>
      {cell.kind === "closed" && !narrow ? (
        <svg className="wgi-day-outline" aria-hidden="true">
          <rect width="100%" height="100%" rx="12" />
        </svg>
      ) : null}
      <span className="wgi-day-date" data-today={cell.today || undefined}>
        {cell.day}
      </span>
      {cell.kind === "future" ? (
        cell.full ? (
          <span className="wgi-day-full">Full</span>
        ) : (
          <span className="wgi-day-count">
            <b>{cell.count}</b> open
          </span>
        )
      ) : null}
      {cell.kind === "past" ? <span className="wgi-day-note">{cell.text}</span> : null}
      {cell.kind === "closed" && !narrow ? <span className="wgi-day-note">Closed</span> : null}
    </>
  );
}

function Legend() {
  return (
    <ul className="wgi-schedule-legend" aria-label="Availability key">
      <li>
        More open
        <span className="wgi-schedule-steps" aria-hidden="true">
          <i data-tone="low" />
          <i data-tone="mid" />
          <i data-tone="high" />
          <i data-tone="full" />
        </span>
        Full
      </li>
      <li>
        <i className="wgi-schedule-closed-key" aria-hidden="true" />
        Closed
      </li>
    </ul>
  );
}

function monthHref(month: string): string {
  return `/admin/schedule?month=${month}`;
}

/* The day a key asked for in another month. The loading boundary can mount
   a fresh view for that month, so it outlives the one that asked. */
let pageFocus: string | null = null;

/* A day that opens its day view on a press. A future one also previews its
   providers. */
function MonthDay({
  cell,
  narrow,
  controller,
  focus,
}: Readonly<{
  cell: ScheduleCell | undefined;
  narrow: boolean;
  controller: PopoverController<DayPreview>;
  focus: ReturnType<typeof createFocusPress>;
}>) {
  if (cell === undefined || cell.kind === "blank") return null;
  const day = (
    <CalendarDay
      value={cell.date}
      aria-label={cell.label}
      className="wgi-day"
      data-kind={cell.kind}
      data-narrow={narrow || undefined}
      data-tone={cell.kind === "future" ? cell.tone : undefined}
    >
      <CellBody cell={cell} narrow={narrow} />
    </CalendarDay>
  );
  if (cell.kind !== "future") return day;
  return (
    <PopoverTrigger
      controller={controller}
      payload={cell.preview}
      render={day}
      onFocus={focus.onFocus}
    />
  );
}

export function ScheduleMonthView({ view }: Readonly<{ view: ScheduleMonth }>) {
  const router = useRouter();
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const pendingSection = usePendingSection();
  const days = view.weeks.flat().filter((cell) => cell.kind !== "blank");
  const cells = new Map(days.map((cell) => [cell.date, cell]));
  const today = days.find((cell) => cell.today)?.date;
  /* Where D and W go: today in this month, else its first day with hours. */
  const anchor =
    today === undefined ? (days.find((cell) => cell.kind !== "closed")?.date ?? null) : null;
  const [calendar] = useState(createCalendarController);
  const [controller] = useState(() => createPopoverController<DayPreview>());
  const [focus] = useState(createFocusPress);
  const warm = useWarmDelay(PREVIEW_REST_MS);

  const columns: CSSProperties & Record<`--${string}`, string> = {
    "--schedule-columns": view.columns
      .map((column) => (column.narrow ? "4rem" : "minmax(0, 1fr)"))
      .join(" "),
  };

  /* The day a key asked for takes focus once its month is on screen. */
  useEffect(() => {
    const target = pageFocus;
    if (target?.startsWith(view.month) !== true) return;
    pageFocus = null;
    calendar.focus(target);
  }, [calendar, view.month]);

  return (
    <section className="wgi-schedule" aria-labelledby={titleId} {...pendingSection}>
      <header className="wgi-schedule-head">
        <div className="wgi-schedule-nav">
          <h1 id={titleId} className="wgi-schedule-title">
            {view.title}
          </h1>
          <ScheduleDateNav
            previous={view.previous === null ? null : monthHref(view.previous)}
            next={view.next === null ? null : monthHref(view.next)}
            todayHref="/admin/schedule"
            unit="month"
          />
        </div>
        <ScheduleToolsWithShortcuts
          value="month"
          targets={{
            today: "/admin/schedule",
            next: view.next === null ? null : monthHref(view.next),
            previous: view.previous === null ? null : monthHref(view.previous),
            day: dayHref(anchor),
            week: weekHref(anchor === null ? null : weekStartOf(anchor), []),
            month: null,
          }}
        />
      </header>
      <div className="wgi-schedule-surface" style={columns}>
        <Calendar
          controller={calendar}
          className="wgi-schedule-month"
          showOutsideDays={false}
          today={today}
          month={view.month}
          min={view.previous === null ? days.at(0)?.date : undefined}
          max={view.next === null ? days.at(-1)?.date : undefined}
          onFocusedChange={(date) => {
            pageFocus = date.startsWith(view.month) ? null : date;
          }}
          onMonthChange={(month, details) => {
            /* The month stays until the next one's days have been read. */
            details.cancel();
            controller.close();
            router.push(monthHref(month), { scroll: false });
          }}
          value={null}
          onValueChange={(date, details) => {
            /* A press opens the day; focus reaching one only previews it. */
            details.cancel();
            if (typeof date === "string" && !focus.pressing()) router.push(dayHref(date));
          }}
        >
          <CalendarGrid aria-labelledby={titleId} className="wgi-schedule-grid">
            <CalendarWeekdays>
              {(weekday) => (
                <CalendarWeekday key={weekday} index={weekday}>
                  {view.columns[weekday]?.label}
                </CalendarWeekday>
              )}
            </CalendarWeekdays>
            <CalendarWeeks>
              {({ date }) => (
                <MonthDay
                  key={date}
                  cell={cells.get(date)}
                  narrow={view.columns[noon(date).getUTCDay()]?.narrow ?? false}
                  controller={controller}
                  focus={focus}
                />
              )}
            </CalendarWeeks>
          </CalendarGrid>
        </Calendar>
        <Legend />
      </div>
      <Popover
        controller={controller}
        openOnHover
        delay={warm.delay}
        onOpenChange={(open, details) => {
          /* The preview is hover's and focus's; a press opens the day. */
          if (details.reason === "trigger-press" && !focus.pressing()) details.cancel();
          else warm.onOpenChange(open);
        }}
      >
        <PopoverContent<DayPreview>
          className="wgi-day-preview"
          paint="card"
          side="right"
          sideOffset={10}
          arrowPadding={14}
          initialFocus="none"
          finalFocus="none"
        >
          {({ payload }) => (payload === undefined ? null : <PreviewDetail preview={payload} />)}
        </PopoverContent>
      </Popover>
    </section>
  );
}
