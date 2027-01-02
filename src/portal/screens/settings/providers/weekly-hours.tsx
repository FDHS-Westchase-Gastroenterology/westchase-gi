"use client";

import { toast } from "@ui-sdk/react/toast";
import { useState } from "react";

import { Button } from "@/design/ui/button";
import type {
  SchedulingSettings,
  SettingsLocation,
  SettingsProvider,
} from "@/domains/scheduling/contract/settings-contracts";
import {
  WEEK_ORDER,
  clockRange,
  dayRuns,
  placeName,
  rulerBarStyle,
  rulerSpan,
  settingsFailureMessage,
  shortDay,
} from "@/domains/scheduling/hours";
import type { MinuteSpan } from "@/domains/scheduling/hours";
import { addDays, shortDate } from "@/platform/time/week-calendar";
import { MoreMenu } from "@/portal/screens/settings/shared/more-menu";
import { appointmentCount } from "@/portal/screens/settings/shared/settings-model";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

import { HoursEditorDialog } from "./hours-editor-dialog";
import { dayWindows, plannedWeeks, weekOn } from "./providers-model";
import type { WeekWindow } from "./providers-model";

function dayLine(windows: readonly WeekWindow[], locations: readonly SettingsLocation[]) {
  const name = (id: string) => {
    const place = locations.find((location) => location.id === id);
    return place === undefined ? "Office" : placeName(place);
  };
  const first = windows.at(0);
  if (first?.followsOffice === true)
    return `${name(first.locationId)} · Office hours, ${clockRange(first.openMinute, first.closeMinute)}`;
  if (windows.length > 0 && windows.every((window) => window.locationId === first?.locationId))
    return `${name(first?.locationId ?? "")} · ${windows.map((w) => clockRange(w.openMinute, w.closeMinute)).join(", ")}`;
  return windows
    .map((w) => `${name(w.locationId)} · ${clockRange(w.openMinute, w.closeMinute)}`)
    .join(", ");
}

function WeekTable({
  week,
  locations,
  span,
}: Readonly<{
  week: readonly WeekWindow[];
  locations: readonly SettingsLocation[];
  span: MinuteSpan;
}>) {
  const working = WEEK_ORDER.filter((day) => week.some((window) => window.weekday === day));
  const rest = WEEK_ORDER.filter((day) => !week.some((window) => window.weekday === day));
  return (
    <dl className="grid grid-cols-[3.5rem_minmax(0,1fr)_minmax(8rem,14rem)] gap-x-4 divide-y divide-wgi-rule">
      {working.map((weekday) => {
        const windows = dayWindows(week, weekday);
        return (
          <div key={weekday} className="col-span-full grid min-h-10 grid-cols-subgrid items-center">
            <dt className="text-[0.875rem] font-bold text-wgi-name">{shortDay(weekday)}</dt>
            <dd className="text-[0.875rem] text-wgi-name tabular-nums">
              {dayLine(windows, locations)}
            </dd>
            <dd aria-hidden="true" className="relative h-2.5 rounded-full bg-slate-100">
              {windows.map((window) => (
                <span
                  key={`${window.locationId}-${String(window.openMinute)}`}
                  className="absolute inset-y-0 rounded-full bg-mint-500"
                  style={rulerBarStyle(span, window.openMinute, window.closeMinute)}
                />
              ))}
            </dd>
          </div>
        );
      })}
      {rest.length === 0 ? null : (
        <div className="col-span-full grid min-h-10 grid-cols-subgrid items-center text-[0.875rem] text-wgi-muted">
          <dt>{dayRuns(rest)}</dt>
          <dd className="tabular-nums">Not working</dd>
        </div>
      )}
    </dl>
  );
}

interface Editing {
  readonly startsOn: string;
  readonly week: readonly WeekWindow[];
}

export function WeeklyHours({
  provider,
  settings,
  send,
}: Readonly<{ provider: SettingsProvider; settings: SchedulingSettings; send: SettingsSend }>) {
  const { locations, today, canEdit } = settings;
  const [editing, setEditing] = useState<Editing | null>(null);
  const span = rulerSpan(locations.flatMap((location) => location.hours));
  const current = weekOn(provider.hours, today);
  const planned = plannedWeeks(provider.hours, today);

  function cancelPlanned(from: string) {
    const before = weekOn(provider.hours, addDays(from, -1));
    const command = {
      kind: "set_provider_weekly_hours",
      id: provider.id,
      expectedVersion: provider.hoursVersion,
      startsOn: from,
      keepBooked: false,
      dryRun: false,
    } as const;
    void send(
      { ...command, hours: before },
      {
        quiet: true,
        undo: {
          headline: `The change from ${shortDate(from)} is cancelled`,
          detail: null,
          inverse: {
            ...command,
            keepBooked: true,
            hours: planned.find((plan) => plan.from === from)?.week ?? before,
          },
          slot: `hours:${provider.id}`,
        },
      },
    ).then((outcome) => {
      if (outcome.ok) return;
      if (outcome.code === "schedule_in_use" && outcome.conflicts !== undefined)
        toast.error(
          `${appointmentCount(outcome.conflicts.length)} booked under the planned hours would be left outside them. Edit the change instead.`,
        );
      else toast.error(settingsFailureMessage(outcome.code));
    });
  }

  return (
    <section
      aria-labelledby="weekly-hours"
      className="flex flex-col gap-2"
      data-tour="weekly-hours"
    >
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h3 id="weekly-hours" className="settings-section-title">
          Weekly hours
        </h3>
        {canEdit ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setEditing({ startsOn: today, week: current });
            }}
          >
            Edit hours
          </Button>
        ) : null}
      </div>
      <WeekTable week={current} locations={locations} span={span} />
      {planned.map((plan) => (
        <section
          key={plan.from}
          aria-label={`Hours from ${shortDate(plan.from)}`}
          className="mt-2 flex flex-col gap-1 rounded-xl bg-slate-50 px-3.5 pt-2.5 pb-2"
        >
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-[0.875rem] font-bold text-wgi-name">
              Changes on {shortDate(plan.from)}
            </h4>
            {canEdit ? (
              <MoreMenu
                label={`More for the change on ${shortDate(plan.from)}`}
                widthClass="min-w-48"
                items={[
                  {
                    label: "Edit this change",
                    onSelect: () => {
                      setEditing({ startsOn: plan.from, week: plan.week });
                    },
                  },
                  {
                    label: "Cancel this change",
                    onSelect: () => {
                      cancelPlanned(plan.from);
                    },
                  },
                ]}
              />
            ) : null}
          </div>
          <WeekTable week={plan.week} locations={locations} span={span} />
        </section>
      ))}
      {editing === null ? null : (
        <HoursEditorDialog
          provider={provider}
          settings={settings}
          startsOn={editing.startsOn}
          week={editing.week}
          send={send}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}
