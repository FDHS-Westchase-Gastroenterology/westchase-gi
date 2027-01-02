"use client";

import { useState } from "react";

import { Check, ChevronDown } from "@/design/icons";
import { RangeCalendar } from "@/design/ui/calendar-pickers";
import { Popover, PopoverContent, PopoverTrigger } from "@/design/ui/popover";
import { ToggleGroup, Toggle } from "@/design/ui/toggle-group";
import { addDays, calendarFormat, noon, shortDate } from "@/platform/time/week-calendar";

/* The Activity log's date filter (issue #357; Figma 511:8877): a pull-down
   whose popover holds the common spans on the left and a month on the
   right (HIG Pull-down buttons; the Calendar app's range picking). A span
   applies the moment it is picked, and so does each click on the month, so
   there is no Apply step: the list behind the popover is the preview. The
   month ends today, because nothing is logged after it. Days are the
   practice's (America/New_York) YYYY-MM-DD strings throughout; `today`
   comes from the server so the server and the browser agree on it. */

type Range = Readonly<{ from?: string; to?: string }>;

function lastMonth(today: string): Range {
  const date = noon(today);
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1));
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}

const PRESETS: readonly (readonly [id: string, label: string, range: (today: string) => Range])[] =
  [
    ["any", "Any date", () => ({})],
    ["today", "Today", (t) => ({ from: t, to: t })],
    ["yesterday", "Yesterday", (t) => ({ from: addDays(t, -1), to: addDays(t, -1) })],
    ["last7", "Last 7 days", (t) => ({ from: addDays(t, -6), to: t })],
    ["last30", "Last 30 days", (t) => ({ from: addDays(t, -29), to: t })],
    ["thisMonth", "This month", (t) => ({ from: `${t.slice(0, 8)}01`, to: t })],
    ["lastMonth", "Last month", lastMonth],
  ];

function matchingPreset(range: Range, today: string) {
  return (
    PRESETS.find(([, , toRange]) => {
      const candidate = toRange(today);
      return candidate.from === range.from && candidate.to === range.to;
    }) ?? null
  );
}

const monthDay = calendarFormat({ month: "short", day: "numeric" });

/** The trigger's words: "Any date", a span's name, or "Sep 14 – 16". */
function activityRangeLabel(range: Range, today: string): string {
  const preset = matchingPreset(range, today);
  if (preset !== null) return preset[1];
  const from = range.from ?? range.to;
  const to = range.to ?? range.from;
  if (from === undefined || to === undefined) return "Any date";
  if (from === to) return monthDay(from);
  if (from.slice(0, 7) === to.slice(0, 7)) {
    return `${monthDay(from)} – ${String(noon(to).getUTCDate())}`;
  }
  return `${monthDay(from)} – ${monthDay(to)}`;
}

/** The popover's footer: "Mon, Sep 14 – Wed, Sep 16 · 3 days". */
function rangeReadout(range: Range): string {
  if (range.from === undefined || range.to === undefined) return "Every day the log holds";
  const days = Math.round((noon(range.to).getTime() - noon(range.from).getTime()) / 86_400_000) + 1;
  const from = shortDate(range.from);
  if (days === 1) return `${from} · 1 day`;
  return `${from} – ${shortDate(range.to)} · ${String(days)} days`;
}

export function ActivityDateRange({
  from,
  to,
  today,
  onChange,
}: Readonly<{
  from?: string;
  to?: string;
  today: string;
  onChange: (range: Range) => void;
}>) {
  const [open, setOpen] = useState(false);
  const range: Range = { from, to };
  const preset = matchingPreset(range, today);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="wgi-activity-pick" data-testid="activity-date-trigger">
        <span>{activityRangeLabel(range, today)}</span>
        <ChevronDown width={14} height={14} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        paint="card"
        className="wgi-activity-popover w-[min(30.6875rem,calc(100vw-1.5rem))] overflow-hidden rounded-[16px] border border-wgi-rule shadow-(--wgi-card-shadow)"
        aria-label="Dates"
        data-testid="activity-date-popover"
      >
        <div className="flex max-[47.99rem]:flex-col">
          <div className="flex flex-none flex-col gap-0.5 border-r border-wgi-rule px-2 py-3 max-[47.99rem]:border-r-0 max-[47.99rem]:border-b">
            <ToggleGroup
              orientation="vertical"
              className="flex flex-col gap-0.5"
              aria-label="Common spans"
              value={preset === null ? [] : [preset[0]]}
              onValueChange={([value]) => {
                const picked = PRESETS.find(([id]) => id === value);
                if (picked === undefined) return;
                onChange(picked[2](today));
                setOpen(false);
              }}
            >
              {PRESETS.map(([id, label]) => (
                <Toggle key={id} value={id} className="wgi-activity-preset">
                  <span>{label}</span>
                  {preset?.[0] === id ? <Check width={14} height={14} aria-hidden="true" /> : null}
                </Toggle>
              ))}
            </ToggleGroup>
            {preset === null ? (
              <p className="wgi-activity-preset" data-pressed="">
                <span>Custom range</span>
                <Check width={14} height={14} aria-hidden="true" />
              </p>
            ) : null}
          </div>
          <RangeCalendar
            className="wgi-activity-cal"
            from={from ?? ""}
            to={to ?? from ?? ""}
            today={today}
            max={today}
            onChange={(nextFrom, nextTo) => {
              onChange({ from: nextFrom, to: nextTo });
            }}
          />
        </div>
        <footer className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-wgi-rule px-5 py-3 text-[0.8125rem] text-wgi-muted">
          <span className="font-semibold text-wgi-name" data-testid="activity-date-readout">
            {rangeReadout(range)}
          </span>
          <span>Nothing is logged after today</span>
        </footer>
      </PopoverContent>
    </Popover>
  );
}
