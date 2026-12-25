"use client";

import { CalendarOffIcon } from "lucide-react";

import { ChevronDown, Ellipsis } from "@/design/icons";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/design/ui/menu";
import { Switch } from "@/design/ui/switch";
import { TIME_OFF_REASONS } from "@/domains/scheduling/contract/settings-contracts";
import type {
  SchedulingSettings,
  SettingsProvider,
  TimeOffReason,
} from "@/domains/scheduling/contract/settings-contracts";
import { reasonLabel } from "@/domains/scheduling/hours";
import { endMinute, practiceMinute } from "@/platform/time/week-calendar";
import { DateSpanPopover, SpanLabel } from "@/portal/screens/settings/shared/date-span-popover";
import { HoursSelects } from "@/portal/screens/settings/shared/hours-selects";
import {
  dateRange,
  datesBetween,
  isOneDay,
  timeOffDays,
} from "@/portal/screens/settings/shared/settings-model";
import type { DateSpan } from "@/portal/screens/settings/shared/settings-model";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

import { timeOffDetail, upcomingTimeOff } from "./providers-model";

/* A provider's time off (issue #352, Figma St2). Upcoming entries list
   soonest first, each removable with Undo. Add time off opens a popover
   beside its link: a month to pick the run of days (or one day and its
   hours), the reason, and before anything is saved a dry run that says how
   many booked appointments the time would cover. Time off never cancels
   them; they join the provider's appointments that need a new time. */

interface Draft extends DateSpan {
  readonly allDay: boolean;
  readonly start: number;
  readonly end: number;
  readonly reason: TimeOffReason;
}

const FRESH: Draft = {
  from: "",
  to: "",
  allDay: true,
  start: 9 * 60,
  end: 12 * 60,
  reason: "personal",
};

function draftCommand(provider: Readonly<SettingsProvider>, draft: Draft, dryRun: boolean) {
  const allDay = draft.allDay || draft.from !== draft.to;
  return {
    kind: "add_time_off",
    id: provider.id,
    startsOn: draft.from,
    endsOn: draft.to,
    allDay,
    startMinute: allDay ? null : draft.start,
    endMinute: allDay ? null : draft.end,
    reason: draft.reason,
    dryRun,
  } as const;
}

function AddTimeOff({
  provider,
  today,
  taken,
  send,
}: Readonly<{
  provider: SettingsProvider;
  today: string;
  taken: readonly string[];
  send: SettingsSend;
}>) {
  const lastName = provider.name.split(/\s+/u).at(-1) ?? provider.name;
  const title = provider.name.startsWith("Dr.") ? `Dr. ${lastName}` : provider.name;
  const isTimed = (draft: Draft) => isOneDay(draft) && !draft.allDay;

  return (
    <DateSpanPopover
      trigger="Add time off"
      title={`Time off for ${title}`}
      fresh={FRESH}
      today={today}
      taken={taken}
      send={send}
      command={(draft, dryRun) => draftCommand(provider, draft, dryRun)}
      isReady={(draft) => draft.from !== "" && (!isTimed(draft) || draft.end > draft.start)}
      submitLabel={() => "Add time off"}
      added={() => "Time off added"}
    >
      {(draft, { change }) => (
        <>
          <div className="flex min-h-6 items-center justify-between gap-3">
            <SpanLabel span={draft} empty="Pick the days" />
            <label className="flex items-center gap-2 text-[0.8125rem] text-(--wgi-name-ink)">
              All day
              <Switch
                checked={!isTimed(draft)}
                disabled={!isOneDay(draft)}
                onCheckedChange={(allDay) => {
                  change({ ...draft, allDay });
                }}
              />
            </label>
          </div>
          {isTimed(draft) ? (
            <div className="flex items-center gap-2">
              <HoursSelects
                from={draft.start}
                until={draft.end}
                labels={{ from: "From", until: "Until" }}
                invalid={draft.end <= draft.start}
                onFrom={(start) => {
                  change({ ...draft, start });
                }}
                onUntil={(end) => {
                  change({ ...draft, end });
                }}
              />
            </div>
          ) : null}
          <Menu>
            <MenuTrigger className="settings-reason">
              <span className="text-(--wgi-muted-ink)">Reason</span>
              <span className="ml-auto font-semibold">{reasonLabel(draft.reason)}</span>
              <ChevronDown aria-hidden="true" className="size-3" />
            </MenuTrigger>
            <MenuContent align="end">
              <MenuRadioGroup
                value={draft.reason}
                onValueChange={(value: string) => {
                  const reason = TIME_OFF_REASONS.find((known) => known === value);
                  if (reason !== undefined) change({ ...draft, reason });
                }}
              >
                {TIME_OFF_REASONS.map((reason) => (
                  <MenuRadioItem key={reason} value={reason} closeOnClick>
                    {reasonLabel(reason)}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        </>
      )}
    </DateSpanPopover>
  );
}

export function TimeOff({
  provider,
  settings,
  send,
}: Readonly<{
  provider: SettingsProvider;
  settings: SchedulingSettings;
  send: SettingsSend;
}>) {
  const { canEdit, today, observedAt } = settings;
  const entries = upcomingTimeOff(provider.timeOff, new Date(observedAt));
  const taken = entries.flatMap((entry) => {
    const { first, last } = timeOffDays(entry);
    return datesBetween(first, last);
  });

  function remove(entry: Readonly<SettingsProvider["timeOff"][number]>) {
    const { first, last } = timeOffDays(entry);
    void send(
      { kind: "remove_time_off", id: provider.id, timeOffId: entry.id },
      {
        undo: {
          headline: "Time off removed",
          detail: `${provider.name} · ${dateRange(first, last)}`,
          inverse: {
            kind: "add_time_off",
            id: provider.id,
            // Days already past cannot be added back; an absence under way resumes today.
            startsOn: first < today ? today : first,
            endsOn: last,
            allDay: entry.allDay,
            startMinute: entry.allDay ? null : practiceMinute(entry.startsAt),
            endMinute: entry.allDay ? null : endMinute(entry.endsAt),
            reason: entry.reason ?? "personal",
            dryRun: false,
          },
        },
      },
    );
  }

  return (
    <section aria-labelledby="time-off" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3 id="time-off" className="settings-section-title">
          Time off
        </h3>
        {canEdit ? (
          <AddTimeOff provider={provider} today={today} taken={taken} send={send} />
        ) : null}
      </div>
      {entries.length === 0 ? (
        <p className="text-[0.8125rem] text-(--wgi-muted-ink)">No time off coming up.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {entries.map((entry) => {
            const { first, last } = timeOffDays(entry);
            return (
              <li key={entry.id} className="settings-time-off-row">
                <CalendarOffIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-(--wgi-muted-ink)"
                />
                <span className="text-[0.8125rem] font-semibold text-(--wgi-name-ink)">
                  {dateRange(first, last)}
                </span>
                <span className="grow text-[0.8125rem] text-(--wgi-muted-ink)">
                  {timeOffDetail(entry)}
                </span>
                {canEdit ? (
                  <Menu>
                    <MenuTrigger
                      className="settings-row-more"
                      aria-label={`More for time off ${dateRange(first, last)}`}
                    >
                      <Ellipsis aria-hidden="true" width={15} height={15} />
                    </MenuTrigger>
                    <MenuContent align="end" className="min-w-44">
                      <MenuGroup>
                        <MenuItem
                          onClick={() => {
                            remove(entry);
                          }}
                        >
                          Remove time off
                        </MenuItem>
                      </MenuGroup>
                    </MenuContent>
                  </Menu>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
