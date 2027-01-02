"use client";

import { Input } from "@/design/ui/input";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuTrigger,
} from "@/design/ui/menu";
import type { SettingsLocation } from "@/domains/scheduling/contract/settings-contracts";
import { placeName } from "@/domains/scheduling/hours";
import { addDays } from "@/platform/time/week-calendar";
import { DateSpanPopover, SpanLabel } from "@/portal/screens/settings/shared/date-span-popover";
import { dateRange } from "@/portal/screens/settings/shared/settings-model";
import type { DateSpan } from "@/portal/screens/settings/shared/settings-model";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

/* An office's closed days (issue #352, Figma St5): the days coming up when
   nobody is booked there, holidays mostly. Add opens a month to pick a day
   or a run of days and a short note; before anything is saved a dry run
   says how many booked appointments fall then. Closing never cancels them:
   they join the office's appointments that need a new time. Days in a row
   with the same note show as one run, and a run reopens in one change, with
   Undo. */

/* The longest run the server accepts in one change. */
const LONGEST_RUN = 61;

interface Draft extends DateSpan {
  readonly note: string;
}

const FRESH: Draft = { from: "", to: "", note: "" };

interface Run {
  readonly ids: readonly string[];
  readonly first: string;
  readonly last: string;
  readonly note: string | null;
}

/** Closed days in a row that share a note, as one run each. */
function runsOf(closures: SettingsLocation["closures"], today: string): Run[] {
  const runs: { ids: string[]; first: string; last: string; note: string | null }[] = [];
  for (const closure of closures
    .filter((each) => each.closedOn >= today)
    .toSorted((a, b) => a.closedOn.localeCompare(b.closedOn))) {
    const run = runs.at(-1);
    if (
      run !== undefined &&
      addDays(run.last, 1) === closure.closedOn &&
      run.note === closure.note
    ) {
      run.ids.push(closure.id);
      run.last = closure.closedOn;
    } else
      runs.push({
        ids: [closure.id],
        first: closure.closedOn,
        last: closure.closedOn,
        note: closure.note,
      });
  }
  return runs;
}

function closeCommand(location: Readonly<SettingsLocation>, draft: Draft, dryRun: boolean) {
  const note = draft.note.trim();
  return {
    kind: "add_location_closure",
    id: location.id,
    closedOn: draft.from,
    closedThrough: draft.to,
    note: note === "" ? null : note,
    dryRun,
  } as const;
}

function AddClosedDays({
  location,
  today,
  taken,
  send,
}: Readonly<{
  location: SettingsLocation;
  today: string;
  taken: readonly string[];
  send: SettingsSend;
}>) {
  const isTooLong = ({ from, to }: DateSpan) => from !== "" && addDays(from, LONGEST_RUN - 1) < to;
  return (
    <DateSpanPopover
      trigger="Add"
      triggerLabel={`Add closed days for ${location.name}`}
      title={`${placeName(location)} closed`}
      fresh={FRESH}
      today={today}
      taken={taken}
      send={send}
      command={(draft, dryRun) => closeCommand(location, draft, dryRun)}
      isReady={(draft) => draft.from !== "" && !isTooLong(draft)}
      submitLabel={(draft) => (draft.from === draft.to ? "Close this day" : "Close these days")}
      added={(draft) => `${placeName(location)} closed ${dateRange(draft.from, draft.to)}`}
    >
      {(draft, { edit }) => (
        <>
          <SpanLabel span={draft} empty="Pick a day, or the first and last day" />
          <Input
            aria-label="Note"
            maxLength={120}
            autoComplete="off"
            placeholder="Note, like Thanksgiving"
            value={draft.note}
            onChange={(event) => {
              edit({ ...draft, note: event.target.value });
            }}
          />
          {isTooLong(draft) ? (
            <p role="status" className="settings-notice">
              Close up to {LONGEST_RUN} days at a time.
            </p>
          ) : null}
        </>
      )}
    </DateSpanPopover>
  );
}

export function ClosedDays({
  location,
  today,
  canEdit,
  send,
}: Readonly<{
  location: SettingsLocation;
  today: string;
  canEdit: boolean;
  send: SettingsSend;
}>) {
  const runs = runsOf(location.closures, today);

  function reopen(run: Readonly<Run>) {
    void send(
      { kind: "remove_location_closure", id: location.id, closureIds: run.ids },
      {
        undo: {
          headline: `${placeName(location)} open ${dateRange(run.first, run.last)}`,
          detail: run.note,
          inverse: {
            kind: "add_location_closure",
            id: location.id,
            closedOn: run.first < today ? today : run.first,
            closedThrough: run.last,
            note: run.note,
            dryRun: false,
          },
        },
      },
    );
  }

  return (
    <div className="flex min-h-12 items-center gap-3 border-t border-wgi-rule px-5 py-2 text-[0.875rem]">
      <span className="me-auto shrink-0 text-wgi-muted">Closed days</span>
      {runs.length === 0 ? (
        <span className="text-end font-semibold text-wgi-name">None coming up</span>
      ) : (
        <ul className="settings-closures" aria-label={`${location.name} closed days`}>
          {runs.map((run) =>
            canEdit ? (
              <li key={run.first}>
                <Menu>
                  <MenuTrigger className="settings-closure" title={run.note ?? undefined}>
                    {dateRange(run.first, run.last)}
                  </MenuTrigger>
                  <MenuContent align="end" className="min-w-48">
                    <MenuGroup>
                      {run.note === null ? null : <MenuGroupLabel>{run.note}</MenuGroupLabel>}
                      <MenuItem
                        onSelect={() => {
                          reopen(run);
                        }}
                      >
                        {run.ids.length === 1 ? "Open this day" : "Open these days"}
                      </MenuItem>
                    </MenuGroup>
                  </MenuContent>
                </Menu>
              </li>
            ) : (
              <li key={run.first} title={run.note ?? undefined} className="settings-closure">
                {dateRange(run.first, run.last)}
              </li>
            ),
          )}
        </ul>
      )}
      {canEdit ? (
        <AddClosedDays
          location={location}
          today={today}
          taken={location.closures.map((closure) => closure.closedOn)}
          send={send}
        />
      ) : null}
    </div>
  );
}
