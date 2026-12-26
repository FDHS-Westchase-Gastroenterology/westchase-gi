"use client";

import { useState } from "react";

import { Plus, X } from "@/design/icons";
import { CalendarDay } from "@/design/ui/calendar";
import { Checkbox } from "@/design/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/design/ui/field";
import {
  Select,
  SelectContent,
  SelectOptions,
  SelectTrigger,
  SelectValue,
} from "@/design/ui/select";
import { Switch } from "@/design/ui/switch";
import type {
  SchedulingSettings,
  SettingsConflict,
  SettingsProvider,
} from "@/domains/scheduling/contract/settings-contracts";
import {
  WEEK_ORDER,
  clockRange,
  longDay,
  placeName,
  settingsFailureMessage,
} from "@/domains/scheduling/hours";
import { addDays, shortDate } from "@/platform/time/week-calendar";
import { HoursSelects } from "@/portal/screens/settings/shared/hours-selects";
import { ConflictList } from "@/portal/screens/settings/shared/needs-new-time";
import {
  SettingsError,
  SettingsSheet,
  SheetActions,
} from "@/portal/screens/settings/shared/settings-dialog";
import { QUARTERS, appointmentCount } from "@/portal/screens/settings/shared/settings-model";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

import {
  dayProblem,
  draftOf,
  hasOfficeDay,
  laterBlock,
  moveBlock,
  officeBlock,
  officeDay,
  plannedWeeks,
  sameWeek,
  startDay,
  weekOfDraft,
  weekOn,
} from "./providers-model";
import type { WeekDraft, WeekWindow } from "./providers-model";

/* Edit hours (issue #352): a provider's whole week, set from a start date.
   Every day is a row: a switch for whether they work it, the office, and
   either Office hours, which takes that office's hours for the day and moves
   when they do, or the provider's own times, chosen from the office's open
   hours. A day turned on starts on office hours at the office they work at
   most.
   Saving sends the week; when bookings would fall outside it, the sheet
   lists them and saves only when asked, keeping them booked to be given new
   times. */

const ANOTHER_DAY = "another";

function nextMonday(today: string): string {
  let day = addDays(today, 1);
  while (new Date(`${day}T12:00:00Z`).getUTCDay() !== 1) day = addDays(day, 1);
  return day;
}

function firstOfNextMonth(today: string): string {
  const [year = 0, month = 1] = today.split("-").map(Number);
  const next =
    month === 12
      ? `${String(year + 1)}-01-01`
      : `${String(year)}-${String(month + 1).padStart(2, "0")}-01`;
  return next;
}

function startChoices(today: string, startsOn: string) {
  const choices = new Map<string, string>([
    [today, `Today, ${shortDate(today)}`],
    [nextMonday(today), `Next Monday, ${shortDate(nextMonday(today))}`],
    [firstOfNextMonth(today), `The 1st of next month, ${shortDate(firstOfNextMonth(today))}`],
  ]);
  if (!choices.has(startsOn)) choices.set(startsOn, shortDate(startsOn));
  return [...choices.entries()].toSorted(([a], [b]) => a.localeCompare(b));
}

function timeChoices(open: number, close: number, current: number, edge: "from" | "until") {
  const within = QUARTERS.filter((minute) =>
    edge === "from" ? minute >= open && minute < close : minute > open && minute <= close,
  );
  return within.includes(current) ? within : [...within, current].toSorted((a, b) => a - b);
}

function BlockRow({
  block,
  index,
  settings,
  onChange,
  onRemove,
}: Readonly<{
  block: WeekWindow;
  index: number;
  settings: SchedulingSettings;
  onChange: (block: WeekWindow) => void;
  onRemove: (() => void) | null;
}>) {
  const { locations } = settings;
  const { weekday, openMinute, closeMinute } = block;
  const day = longDay(weekday);
  const which = index === 0 ? day : `${day}, later`;
  const location = locations.find((each) => each.id === block.locationId);
  const office = officeDay(location, weekday) ?? { open: 0, close: 24 * 60 };
  const offices = locations.map((each) => {
    const closed = officeDay(each, weekday) === null;
    return {
      value: each.id,
      label: `${placeName(each)}${closed ? " (closed)" : ""}`,
      disabled: closed,
    };
  });
  return (
    <div className="settings-hours-block">
      <Select
        items={offices}
        value={block.locationId}
        onValueChange={(id) => {
          const next = locations.find((each) => each.id === id);
          if (next !== undefined) onChange(moveBlock(block, next));
        }}
      >
        <SelectTrigger
          aria-label={`${which}: office`}
          className="settings-time-select settings-hours-office"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectOptions items={offices} />
        </SelectContent>
      </Select>
      {block.followsOffice ? (
        <span className="settings-hours-office-times">{clockRange(openMinute, closeMinute)}</span>
      ) : (
        <HoursSelects
          from={openMinute}
          until={closeMinute}
          labels={{ from: `${which}: from`, until: `${which}: until` }}
          choices={{
            from: timeChoices(office.open, office.close, openMinute, "from"),
            until: timeChoices(office.open, office.close, closeMinute, "until"),
          }}
          onFrom={(from) => {
            onChange({ ...block, openMinute: from });
          }}
          onUntil={(until) => {
            onChange({ ...block, closeMinute: until });
          }}
        />
      )}
      {onRemove === null ? null : (
        <button
          type="button"
          className="settings-row-more"
          aria-label={`Remove ${day}'s later hours`}
          onClick={onRemove}
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function StartField({
  today,
  startsOn,
  replaces,
  onChange,
}: Readonly<{
  today: string;
  startsOn: string;
  /** The planned changes this week would replace. */
  replaces: readonly string[];
  onChange: (day: string) => void;
}>) {
  const [picking, setPicking] = useState(false);
  const starts = [
    ...startChoices(today, startsOn).map(([value, label]) => ({ value, label })),
    { value: ANOTHER_DAY, label: "Another day…" },
  ];
  return (
    <Field>
      <FieldLabel htmlFor="hours-starts-on">Starting</FieldLabel>
      <Select
        items={starts}
        value={picking ? ANOTHER_DAY : startsOn}
        onValueChange={(next) => {
          if (next === null) return;
          const picked = next === ANOTHER_DAY;
          setPicking(picked);
          if (!picked) onChange(next);
        }}
      >
        <SelectTrigger id="hours-starts-on" data-initial-focus>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectOptions items={starts} />
        </SelectContent>
      </Select>
      {picking ? (
        <CalendarDay
          className="settings-span-calendar"
          day={startsOn}
          min={today}
          max={addDays(today, 366)}
          disabled={false}
          onChange={(day) => {
            onChange(day);
            setPicking(false);
          }}
        />
      ) : null}
      {replaces.length > 0 ? (
        <FieldDescription>
          This replaces the change on {replaces.map((day) => shortDate(day)).join(" and ")}.
        </FieldDescription>
      ) : null}
    </Field>
  );
}

function DayEditor({
  weekday,
  blocks,
  draft,
  problem,
  settings,
  onChange,
}: Readonly<{
  weekday: number;
  blocks: readonly WeekWindow[];
  draft: WeekDraft;
  problem: string | null;
  settings: SchedulingSettings;
  onChange: (blocks: readonly WeekWindow[]) => void;
}>) {
  const { locations } = settings;
  const first = blocks.at(0);
  const following = first?.followsOffice === true;
  const later = following ? null : laterBlock(blocks, locations);
  const canFollow =
    first !== undefined &&
    hasOfficeDay(
      locations.find((each) => each.id === first.locationId),
      weekday,
    );
  return (
    <li className="settings-hours-edit-day">
      <label className="settings-hours-edit-switch">
        <Switch
          checked={blocks.length > 0}
          onCheckedChange={(on) => {
            onChange(on ? startDay(draft, weekday, locations) : []);
          }}
        />
        <span className="settings-office-day-name">{longDay(weekday)}</span>
      </label>
      <div className="flex min-w-0 flex-col gap-2">
        {blocks.length === 0 ? <span className="settings-hours-off">Not working</span> : null}
        {blocks.map((block, index) => (
          <BlockRow
            // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- a day's blocks are positional: the first stays the first while its times change
            key={index}
            block={block}
            index={index}
            settings={settings}
            onChange={(changed) => {
              onChange(blocks.map((each, at) => (at === index ? changed : each)));
            }}
            onRemove={
              index === 0
                ? null
                : () => {
                    onChange(blocks.filter((_, at) => at !== index));
                  }
            }
          />
        ))}
        {later === null || blocks.length >= 3 ? null : (
          <button
            type="button"
            className="settings-text-command self-start"
            onClick={() => {
              onChange([...blocks, later]);
            }}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add hours later in the day
          </button>
        )}
        {first === undefined ? null : (
          <label className="settings-hours-follow">
            <Checkbox
              checked={following}
              disabled={!canFollow}
              onCheckedChange={(checked) => {
                onChange(
                  checked === true
                    ? [officeBlock(first, locations)]
                    : [{ ...first, followsOffice: false }],
                );
              }}
            />
            Office hours
          </label>
        )}
        {problem === null ? null : <FieldError>{problem}</FieldError>}
      </div>
    </li>
  );
}

export function HoursEditorDialog({
  provider,
  settings,
  startsOn: initialStart,
  week,
  send,
  onClose,
}: Readonly<{
  provider: SettingsProvider;
  settings: SchedulingSettings;
  startsOn: string;
  week: readonly WeekWindow[];
  send: SettingsSend;
  onClose: () => void;
}>) {
  const { locations, today } = settings;
  const [startsOn, setStartsOn] = useState(initialStart);
  const [draft, setDraft] = useState<WeekDraft>(() => draftOf(week));
  const [conflicts, setConflicts] = useState<readonly SettingsConflict[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const next = weekOfDraft(draft);
  const problems = new Map(
    WEEK_ORDER.flatMap((weekday) => {
      const problem = dayProblem(draft.get(weekday) ?? [], locations);
      return problem === null ? [] : [[weekday, problem] as const];
    }),
  );
  const before = weekOn(provider.hours, startsOn);
  const canSave = problems.size === 0 && !sameWeek(next, before);

  async function save(keepBooked: boolean) {
    if (!canSave) return;
    setPending(true);
    setError(null);
    const command = {
      kind: "set_provider_weekly_hours",
      id: provider.id,
      expectedVersion: provider.hoursVersion,
      startsOn,
      dryRun: false,
    } as const;
    const kept = keepBooked && conflicts !== null ? conflicts.length : 0;
    try {
      const outcome = await send(
        { ...command, hours: next, keepBooked },
        {
          quiet: true,
          undo: {
            headline:
              startsOn === today
                ? `${provider.name}'s hours changed`
                : `${provider.name}'s hours change on ${shortDate(startsOn)}`,
            detail:
              kept === 0
                ? null
                : `${appointmentCount(kept)} need${kept === 1 ? "s" : ""} a new time.`,
            inverse: { ...command, hours: before, keepBooked: true },
            slot: `hours:${provider.id}`,
          },
        },
      );
      if (outcome.ok) onClose();
      else if (outcome.code === "schedule_in_use" && outcome.conflicts !== undefined)
        setConflicts(outcome.conflicts);
      else setError(settingsFailureMessage(outcome.code));
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsSheet
      title={`${provider.name}'s hours`}
      testId="hours-editor-dialog"
      className="settings-hours-editor"
      busy={pending}
      onClose={onClose}
      onSubmit={() => {
        void save(conflicts !== null);
      }}
      footer={
        <SheetActions
          busy={pending}
          valid={conflicts !== null || canSave}
          submitLabel={
            pending ? "Saving…" : conflicts === null ? "Save hours" : "Save and keep them booked"
          }
          cancelLabel={conflicts === null ? "Cancel" : "Back"}
          onCancel={() => {
            if (conflicts === null) onClose();
            else setConflicts(null);
          }}
        />
      }
    >
      {conflicts === null ? (
        <div className="flex flex-col gap-4">
          <StartField
            today={today}
            startsOn={startsOn}
            replaces={plannedWeeks(provider.hours, today).flatMap(({ from }) =>
              from > startsOn ? [from] : [],
            )}
            onChange={setStartsOn}
          />
          <ul className="settings-hours-edit" aria-label="Days of the week">
            {WEEK_ORDER.map((weekday) => (
              <DayEditor
                key={weekday}
                weekday={weekday}
                blocks={draft.get(weekday) ?? []}
                draft={draft}
                problem={problems.get(weekday) ?? null}
                settings={settings}
                onChange={(blocks) => {
                  setDraft(new Map([...draft, [weekday, blocks]]));
                  setError(null);
                }}
              />
            ))}
          </ul>
          <SettingsError message={error} />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p
            role="status"
            className="text-[0.9375rem] leading-6 font-semibold text-(--wgi-name-ink)"
          >
            {appointmentCount(conflicts.length)} {conflicts.length === 1 ? "is" : "are"} booked
            outside these hours.
          </p>
          <ConflictList conflicts={conflicts} />
          <p className="text-[0.8125rem] leading-5 text-(--wgi-muted-ink)">
            They stay booked, and {provider.name}&apos;s page lists them until each has a new time.
          </p>
        </div>
      )}
    </SettingsSheet>
  );
}
