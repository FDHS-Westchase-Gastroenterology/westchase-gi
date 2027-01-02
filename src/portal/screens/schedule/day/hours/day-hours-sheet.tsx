"use client";

import { toast } from "@ui-sdk/react/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

import { Calendar, ChevronDown, Clock, MapPin, Repeat } from "@/design/icons";
import { Button, PlainButton } from "@/design/ui/button";
import { Dialog, DialogClose, DialogTitle } from "@/design/ui/dialog";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/design/ui/menu";
import { SegmentedControl } from "@/design/ui/segmented-control";
import { Slider } from "@/design/ui/slider";
import { Switch } from "@/design/ui/switch";
import { showUndoToast } from "@/design/ui/undo-toast";
import type { UndoResult } from "@/design/ui/undo-toast";
import { readDayHoursFor, setDayHours, undoDayHours } from "@/domains/scheduling/actions";
import type {
  DayHours,
  DayHoursConflict,
  DayHoursOutcome,
  DayHoursProvider,
  DayHoursScope,
} from "@/domains/scheduling/contract/day-hours-contracts";
import {
  QUARTER_HOUR,
  clockOf,
  longDay,
  placeName,
  rulerAt,
  rulerBarStyle,
  rulerGridStyle,
  rulerLabels,
  shortName,
} from "@/domains/scheduling/hours";
import {
  calendarFormat,
  endMinute,
  practiceMinute,
  practiceTime,
  shortDate,
} from "@/platform/time/week-calendar";
import { confirmSave } from "@/portal/parts/shell/feedback/confirm-save";
import { HelpButton } from "@/portal/parts/shell/help-button";
import { PortalDialogContent } from "@/portal/parts/shell/portal-dialog";

import {
  addedLine,
  baselineOf,
  closedLine,
  firstName,
  homeOf,
  hoursFailureMessage,
  hoursWords,
  keepChoice,
  keepPast,
  lockMinute,
  monthDay,
  movedTo,
  nowMinute,
  offText,
  officeHours,
  rowAway,
  sameWindows,
  saveLabel,
  savedDetail,
  savedHeadline,
  scopeLine,
  sheetSpan,
  strandedIds,
  switchedOn,
  timeOffLine,
  undoFailureMessage,
  usualLine,
  windowRange,
  worksAhead,
} from "./day-hours-model";
import type { HoursWindow, RowCheck, SavedChange } from "./day-hours-model";

import "@/portal/screens/schedule/schedule.css";
import "@/portal/screens/schedule/day/schedule-day.css";

/* The Day view's Hours sheet (issue #353): every bookable provider's hours on the viewed day as
   bars on one ruler, with dry-run conflict checks and version-checked Undo. */

interface LiveDrag {
  readonly providerId: string;
  readonly index: number;
  readonly windows: readonly HoursWindow[];
}

const READ_FAILED = "The hours couldn't be read. Try again.";
const SEND_FAILED = "The hours couldn't be saved. Check the schedule and try again.";
const DRAG_HINT = "Drag the ends of a bar to change a provider’s hours.";
const PREFETCH_MS = 30_000;
const CHECK_PAUSE = 250;
const longDate = calendarFormat({ month: "long", day: "numeric" });

function Patient({ children }: Readonly<{ children: ReactNode }>) {
  return <span data-ui-redact="patient-name">{children}</span>;
}

export function HoursButton({
  date,
  onReschedule,
}: Readonly<{ date: string; onReschedule: (appointmentId: string) => void }>) {
  const [hours, setHours] = useState<DayHours | null>(null);
  const [reading, setReading] = useState(false);
  const early = useRef<{ date: string; at: number; read: Promise<DayHoursOutcome> } | null>(null);

  const read = async () => {
    const started = early.current;
    if (started?.date === date && Date.now() - started.at < PREFETCH_MS) return started.read;
    const next = readDayHoursFor(date);
    next.catch(() => undefined);
    early.current = { date, at: Date.now(), read: next };
    return next;
  };
  const prefetch = () => {
    void read();
  };

  return (
    <>
      <PlainButton
        className="wgi-schedule-today wgi-hours-pill"
        aria-haspopup="dialog"
        aria-busy={reading || undefined}
        onPointerEnter={prefetch}
        onFocus={prefetch}
        onClick={() => {
          if (reading) return;
          setReading(true);
          startTransition(async () => {
            try {
              const outcome = await read();
              early.current = null;
              if (outcome.ok) setHours(outcome);
              else toast.error(hoursFailureMessage(outcome.code));
            } catch {
              early.current = null;
              toast.error(READ_FAILED);
            } finally {
              setReading(false);
            }
          });
        }}
      >
        <Clock aria-hidden="true" className="size-4 shrink-0" />
        Hours
      </PlainButton>
      {hours === null ? null : (
        <HoursSheet
          key={hours.observedAt}
          hours={hours}
          onClosed={(appointmentId) => {
            setHours(null);
            if (appointmentId !== null) onReschedule(appointmentId);
          }}
        />
      )}
    </>
  );
}

type Saved = SavedChange & { readonly changeId: string; readonly version: string };

const dayHoursCommand = (
  hours: Readonly<DayHours>,
  scope: DayHoursScope,
  provider: Readonly<DayHoursProvider>,
  windows: readonly HoursWindow[],
  dryRun: boolean,
) => ({
  providerId: provider.id,
  date: hours.date,
  scope,
  windows,
  expectedVersion: provider.version,
  dryRun,
});

async function askDryRun(command: ReturnType<typeof dayHoursCommand>): Promise<RowCheck> {
  try {
    const outcome = await setDayHours({ idempotencyKey: crypto.randomUUID(), command });
    if (outcome.ok) return { state: "ok", openCount: outcome.openCount };
    if ("conflicts" in outcome) return { state: "conflict", conflicts: outcome.conflicts };
    return { state: "refused", message: hoursFailureMessage(outcome.code) };
  } catch {
    return { state: "refused", message: SEND_FAILED };
  }
}

async function saveInTurn(
  hours: Readonly<DayHours>,
  scope: DayHoursScope,
  rows: readonly { readonly provider: DayHoursProvider; readonly draft: readonly HoursWindow[] }[],
) {
  const saved: Saved[] = [];
  for (const { provider, draft: windows } of rows) {
    const command = dayHoursCommand(hours, scope, provider, windows, false);
    const outcome = await confirmSave(async (idempotencyKey) =>
      setDayHours({ idempotencyKey, command }),
    );
    if (!outcome.ok) return { saved, refused: { provider, outcome } };
    if (outcome.changeId !== undefined) {
      saved.push({
        provider,
        windows,
        openCount: outcome.openCount,
        changeId: outcome.changeId,
        version: outcome.version,
      });
    }
  }
  return { saved, refused: null };
}

async function undoInTurn(saved: readonly Saved[]): Promise<UndoResult> {
  for (const { changeId, version } of saved.toReversed()) {
    const outcome = await confirmSave(async (idempotencyKey) =>
      undoDayHours({ idempotencyKey, changeId, expectedVersion: version }),
    );
    if (!outcome.ok) return { ok: false, message: undoFailureMessage(outcome.code) };
  }
  return { ok: true, message: "The hours are back as they were" };
}

interface HoursLine {
  readonly draft?: readonly HoursWindow[];
  readonly settled?: readonly HoursWindow[];
  readonly check?: RowCheck;
}

const lineKey = (scope: DayHoursScope, providerId: string) => `${scope}:${providerId}`;

function useHoursEditor(
  hours: Readonly<DayHours>,
  onClosed: (rescheduleId: string | null) => void,
) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const reschedule = useRef<string | null>(null);
  const sent = useRef(new Map<string, number>());
  const waiting = useRef(new Map<string, number>());
  const [scope, setScope] = useState<DayHoursScope>("date");
  const [lines, setLines] = useState<Readonly<Record<string, HoursLine | undefined>>>({});
  const [live, setLive] = useState<LiveDrag | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = lockMinute(hours);
  const span = sheetSpan(hours.locations);

  const rows = hours.providers.map((provider) => {
    const line = lines[lineKey(scope, provider.id)];
    const baseline = baselineOf(provider, scope);
    const draft = line?.draft ?? baseline;
    const dragged = live?.providerId === provider.id ? live : null;
    return {
      provider,
      draft,
      live: dragged,
      shown: dragged?.windows ?? draft,
      settled: line?.settled ?? baseline,
      check: line?.check,
      away: rowAway(provider, scope, span),
      isChanged: !sameWindows(draft, baseline),
      isAdded: baseline.length === 0 && worksAhead(draft, lock),
    };
  });
  const changed = rows.filter((row) => row.isChanged);
  const ready = changed.length > 0 && changed.every((row) => row.check?.state === "ok") && !saving;
  const amend = (line: string, change: HoursLine) => {
    setLines((all) => ({ ...all, [line]: { ...all[line], ...change } }));
  };

  function commit(provider: Readonly<DayHoursProvider>, next: readonly HoursWindow[]) {
    const windows = keepPast(next, provider.windows, lock);
    const line = lineKey(scope, provider.id);
    const ask = (sent.current.get(line) ?? 0) + 1;
    const answer = (check: RowCheck) => {
      if (ask !== sent.current.get(line)) return;
      amend(line, check.state === "ok" ? { check, settled: windows } : { check });
    };
    sent.current.set(line, ask);
    window.clearTimeout(waiting.current.get(line));
    setLive(null);
    setError(null);
    const reverting = sameWindows(windows, baselineOf(provider, scope));
    amend(line, { draft: windows, check: undefined, ...(reverting ? { settled: windows } : {}) });
    if (reverting) return;
    answer({ state: "checking" });
    waiting.current.set(
      line,
      window.setTimeout(() => {
        startTransition(async () => {
          answer(await askDryRun(dayHoursCommand(hours, scope, provider, windows, true)));
        });
      }, CHECK_PAUSE),
    );
  }

  function save() {
    if (!ready) return;
    const refresh = () => {
      router.refresh();
    };
    setSaving(true);
    setError(null);
    startTransition(async () => {
      const { saved, refused } = await saveInTurn(hours, scope, changed);
      const failure = refused === null ? null : hoursFailureMessage(refused.outcome.code);
      setSaving(false);
      if (refused !== null && "conflicts" in refused.outcome) {
        amend(lineKey(scope, refused.provider.id), {
          check: { state: "conflict", conflicts: refused.outcome.conflicts },
        });
      }
      if (saved.length === 0) {
        if (failure !== null) setError(failure);
        else {
          refresh();
          setOpen(false);
        }
        return;
      }
      refresh();
      showUndoToast({
        headline: savedHeadline(scope, hours),
        detail: savedDetail(saved, scope, hours),
        undo: async () => undoInTurn(saved),
        onSettled: refresh,
      });
      if (failure !== null) toast.error(failure);
      setOpen(false);
    });
  }

  return {
    dialog: {
      open,
      onOpenChange: setOpen,
      onOpenChangeComplete: (settled: boolean) => {
        if (settled) return;
        for (const timer of waiting.current.values()) window.clearTimeout(timer);
        onClosed(reschedule.current);
      },
    },
    hours,
    scope,
    lock,
    span,
    now: scope === "date" ? nowMinute(hours) : null,
    rows,
    saving,
    error,
    ready,
    chooseScope: (next: DayHoursScope) => {
      if (saving) return;
      setLive(null);
      setError(null);
      setScope(next);
    },
    drag: setLive,
    commit,
    save,
    rescheduleNext: (appointmentId: string) => {
      reschedule.current = appointmentId;
    },
  };
}

type HoursEditor = ReturnType<typeof useHoursEditor>;
type HoursRowView = HoursEditor["rows"][number];

function HoursSheet({
  hours,
  onClosed,
}: Readonly<{ hours: DayHours; onClosed: (rescheduleId: string | null) => void }>) {
  const editor = useHoursEditor(hours, onClosed);
  const { scope, lock, span, now, rows, saving, error, ready } = editor;
  const weekday = longDay(hours.weekday);
  const line = scopeLine(scope, hours);
  const added = rows.filter((row) => row.isAdded);
  const onlyAdded = added.length === 1 ? added.at(0) : undefined;
  const subtitle =
    onlyAdded?.check?.state === "ok"
      ? addedLine(onlyAdded.provider.name, scope, hours, onlyAdded.check.openCount)
      : (closedLine(hours, lock) ?? DRAG_HINT);
  const groups = hours.locations.flatMap((place) => {
    const own = rows.filter((row) => homeOf(row.provider, hours.locations) === place.id);
    const working = own.filter((row) => row.draft.length > 0 && row.away === undefined).length;
    return own.length > 0 ? [{ place, rows: own, working }] : [];
  });
  const settingsFor = rows.find((row) => row.isChanged) ?? rows.at(0);

  return (
    <Dialog dismissible={!saving} closeOnOutsidePress={false} {...editor.dialog}>
      <PortalDialogContent className="wgi-hours-sheet">
        <header className="px-7 pt-6 max-[47.99rem]:px-5">
          <DialogTitle className="portal-confirm-dialog-title m-0 text-[1.25rem]">
            Hours for {shortDate(hours.date).split(",").at(0)}, {longDate(hours.date)}
          </DialogTitle>
          <p className="mt-1 text-[0.875rem] text-wgi-muted" aria-live="polite">
            {subtitle}
          </p>
        </header>
        <div className="mx-7 mt-4 flex items-center gap-4 border-b border-wgi-rule pb-3.5 max-[47.99rem]:mx-5 max-[47.99rem]:flex-col max-[47.99rem]:items-stretch max-[47.99rem]:gap-2">
          <SegmentedControl<DayHoursScope>
            aria-label="Which days"
            options={[
              { value: "date", label: "This day only", icon: <Calendar aria-hidden="true" /> },
              {
                value: "weekday_from",
                label: `Every ${weekday}`,
                icon: <Repeat aria-hidden="true" />,
              },
            ]}
            value={scope}
            disabled={saving}
            className="w-[22rem] flex-none max-[47.99rem]:w-auto"
            onValueChange={editor.chooseScope}
          />
          <p className="min-w-0 text-[0.8125rem] leading-[1.35] text-wgi-muted">
            {line.lead === "" ? null : (
              <strong className="me-[0.25em] font-bold text-wgi-name">{line.lead}</strong>
            )}
            {line.rest}
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-7 pb-3 max-[47.99rem]:px-5">
          <div aria-hidden="true" className="wgi-hours-ruler">
            <span className="wgi-hours-ruler-marks">
              {rulerLabels(span.open + 60, span.close).map(({ minute, label }) => (
                <span key={minute} style={{ left: `${String(rulerAt(span, minute))}%` }}>
                  {label}
                </span>
              ))}
              {now !== null && now > span.open && now < span.close ? (
                <span
                  className="wgi-hours-now-tick"
                  style={{ left: `${String(rulerAt(span, now))}%` }}
                />
              ) : null}
            </span>
          </div>
          {groups.map(({ place, rows: own, working }) => (
            <section key={place.id} aria-label={placeName(place)}>
              <h3 className="flex items-baseline gap-2.5 pt-3.5 pb-1 text-[0.75rem] font-semibold text-wgi-muted">
                <span className="leading-[1.2] font-bold tracking-[0.06em] text-wgi-label uppercase">
                  {placeName(place)}
                </span>
                {`${String(working)} of ${String(own.length)} working`}
              </h3>
              {own.map((row) => (
                <HoursRow key={row.provider.id} row={row} editor={editor} />
              ))}
            </section>
          ))}
        </div>
        <footer className="flex flex-none flex-wrap items-center gap-x-4 gap-y-3 border-t border-wgi-rule bg-wgi-band px-7 py-3.5 max-[47.99rem]:px-5">
          <HelpButton
            topic="changing-hours-one-day"
            values={{ date: shortDate(hours.date), weekday }}
          />
          {settingsFor === undefined ? null : (
            <Link
              href={`/admin/settings/providers?provider=${settingsFor.provider.id}`}
              className="wgi-hours-settings-link"
            >
              Weekly hours and time off are in Settings ›
            </Link>
          )}
          {error === null ? null : (
            <p className="order-3 basis-full text-[0.8125rem] text-coral-700" role="alert">
              {error}
            </p>
          )}
          <div className="ml-auto flex gap-2">
            <DialogClose disabled={saving} render={<Button variant="outline" />}>
              Cancel
            </DialogClose>
            <Button disabled={!ready} aria-busy={saving || undefined} onClick={editor.save}>
              {saving ? "Saving…" : saveLabel(scope, hours)}
            </Button>
          </div>
        </footer>
      </PortalDialogContent>
    </Dialog>
  );
}

function subLine({ provider, shown, draft, away }: HoursRowView, scope: DayHoursScope): string {
  if (away !== undefined) return timeOffLine(away);
  if (draft.length === 0) return usualLine(provider);
  const partial = scope === "date" ? provider.timeOff.at(0) : undefined;
  return partial === undefined
    ? hoursWords(shown)
    : `${hoursWords(shown)} · ${timeOffLine(partial)}`;
}

function dragCallout(row: HoursRowView, span: HoursEditor["span"]) {
  const liveWindow = row.live?.windows.at(row.live.index);
  if (liveWindow === undefined) return null;
  const ends = liveWindow.closeMinute !== row.draft.at(row.live?.index ?? -1)?.closeMinute;
  const minute = ends ? liveWindow.closeMinute : liveWindow.openMinute;
  return {
    text: `${ends ? "Ends" : "Starts"} ${clockOf(minute)}`,
    left: `${String(rulerAt(span, minute))}%`,
  };
}

function HoursTrack({
  row,
  editor,
  hasConflict,
  trackRef,
}: Readonly<{
  row: HoursRowView;
  editor: HoursEditor;
  hasConflict: boolean;
  trackRef: RefObject<HTMLDivElement | null>;
}>) {
  const { hours, scope, span, now } = editor;
  const { provider, draft, shown, away } = row;
  const stranded = strandedIds(provider, shown);
  const pill = dragCallout(row, span);
  const dateOnly = scope === "date";
  const settled = row.live !== null || hasConflict ? row.settled : [];
  const timeOff = dateOnly ? provider.timeOff : [];
  const bookings = dateOnly ? provider.bookings : [];

  return (
    <div ref={trackRef} className="wgi-hours-track" style={rulerGridStyle(span)}>
      {now !== null && now > span.open ? (
        <span
          className="pointer-events-none absolute inset-y-0 bg-slate-100/80 shadow-[inset_-2px_0_0_var(--color-coral-500)]"
          style={rulerBarStyle(span, span.open, now)}
        />
      ) : null}
      {draft.length === 0 && away === undefined ? (
        <span className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-2 text-[0.75rem] text-wgi-muted">
          {offText(scope, hours.weekday)}
        </span>
      ) : null}
      {settled.map((window) => (
        <span
          key={`was-${String(window.openMinute)}`}
          aria-hidden="true"
          className="wgi-hours-was"
          style={rulerBarStyle(span, window.openMinute, window.closeMinute)}
        />
      ))}
      {away === undefined
        ? draft.map((window, index) => (
            // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- positional day windows must not remount while dragged
            <WindowBar key={index} row={row} index={index} window={window} editor={editor} />
          ))
        : null}
      {timeOff.map((entry) => (
        <span
          key={`${String(entry.startMinute)}-${String(entry.endMinute)}`}
          aria-hidden="true"
          className="wgi-hours-away"
          style={rulerBarStyle(span, entry.startMinute, entry.endMinute)}
        />
      ))}
      {pill === null ? null : (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-3.5 z-2 -translate-x-1/2 rounded-full bg-navy-800 px-2 py-[0.0625rem] text-[0.6875rem] font-semibold whitespace-nowrap text-white"
          style={{ left: pill.left }}
        >
          {pill.text}
        </span>
      )}
      {bookings.map((booking) => (
        <span
          key={booking.id}
          aria-hidden="true"
          className="wgi-hours-tick"
          data-stranded={stranded.has(booking.id) ? "" : undefined}
          style={rulerBarStyle(span, practiceMinute(booking.startsAt), endMinute(booking.endsAt))}
        />
      ))}
    </div>
  );
}

function OfficePicker({
  row: { provider, draft },
  editor: { hours, lock, commit },
}: Readonly<{ row: HoursRowView; editor: HoursEditor }>) {
  const place = hours.locations.find((location) => location.id === draft.at(0)?.locationId);
  return (
    <Menu>
      <MenuTrigger
        className="wgi-hours-place"
        aria-label={`${provider.name}'s office: ${place === undefined ? "none" : placeName(place)}`}
      >
        <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{place === undefined ? "Office" : placeName(place)}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
      </MenuTrigger>
      <MenuContent className="min-w-48">
        <MenuRadioGroup
          value={place?.id ?? ""}
          onValueChange={(id: string) => {
            commit(provider, movedTo(draft, id, hours.locations, lock));
          }}
        >
          {hours.locations.map((location) => (
            <MenuRadioItem
              key={location.id}
              value={location.id}
              closeOnSelect
              disabled={officeHours(location) === null}
            >
              <span className="truncate">{placeName(location)}</span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function HoursRow({ row, editor }: Readonly<{ row: HoursRowView; editor: HoursEditor }>) {
  const { hours, scope, lock, commit } = editor;
  const { provider, draft, away, check } = row;
  const conflict = check?.state === "conflict" ? check : null;
  const nameId = `${provider.id}-hours-name`;
  const awayId = `${provider.id}-hours-away`;
  const track = useRef<HTMLDivElement>(null);
  const whenOn = switchedOn(provider, hours.locations, lock);
  const working = worksAhead(draft, lock);

  return (
    <>
      <div
        className="wgi-hours-row"
        data-off={draft.length > 0 ? undefined : ""}
        data-away={away === undefined ? undefined : ""}
        data-added={row.isAdded ? "" : undefined}
        data-conflict={conflict === null ? undefined : ""}
      >
        <div className="flex min-w-0 flex-col items-start gap-px">
          <span id={nameId} className="wgi-hours-name">
            {provider.name}
          </span>
          {row.isAdded ? (
            <OfficePicker row={row} editor={editor} />
          ) : (
            <span className="max-w-full truncate text-[0.75rem] text-wgi-muted">
              {subLine(row, scope)}
            </span>
          )}
        </div>
        <HoursTrack row={row} editor={editor} hasConflict={conflict !== null} trackRef={track} />
        <Switch
          checked={working}
          disabled={away !== undefined || (whenOn.length === 0 && !working)}
          aria-labelledby={nameId}
          aria-describedby={away !== undefined ? awayId : undefined}
          onCheckedChange={(on: boolean) => {
            commit(provider, on ? whenOn : []);
          }}
        />
        {away === undefined ? null : (
          <span id={awayId} className="sr-only">
            Time off is set in Settings
          </span>
        )}
      </div>
      {conflict === null ? null : (
        <ConflictBanner
          row={row}
          editor={editor}
          conflicts={conflict.conflicts}
          onKeep={() => {
            commit(provider, row.settled);
            requestAnimationFrame(() => {
              const ends = track.current?.querySelectorAll<HTMLInputElement>("input[type=range]");
              (ends === undefined ? undefined : [...ends].at(-1))?.focus();
            });
          }}
        />
      )}
      {check?.state === "refused" ? (
        <p className="mt-1 mb-1.5 text-[0.8125rem] text-coral-700" role="alert">
          {check.message}
        </p>
      ) : null}
    </>
  );
}

function WindowBar({
  row: { provider, draft, shown },
  index,
  window,
  editor: { hours, span, lock, drag, commit },
}: Readonly<{ row: HoursRowView; index: number; window: HoursWindow; editor: HoursEditor }>) {
  const label = `${provider.name}${draft.length > 1 ? `, window ${String(index + 1)}` : ""}`;
  if (lock !== null && window.closeMinute <= lock) {
    return (
      <span
        className="wgi-hours-bar"
        style={rulerBarStyle(span, window.openMinute, window.closeMinute)}
        role="img"
        aria-label={`${label}: ${clockOf(window.openMinute)} to ${clockOf(window.closeMinute)}, passed`}
      />
    );
  }
  const current = shown.at(index) ?? window;
  const { open: min, close: max } = windowRange(draft, index, window, hours.locations, span, lock);
  const draggedTo = ([open = 0, close = 0]: readonly number[]) => {
    const started = lock !== null && window.openMinute < lock;
    return draft.with(index, {
      ...window,
      openMinute: started ? window.openMinute : open,
      closeMinute: started ? Math.max(close, lock, window.openMinute + QUARTER_HOUR) : close,
    });
  };
  return (
    <Slider
      className="wgi-hours-slider"
      style={rulerBarStyle(span, min, max)}
      min={min}
      max={max}
      step={QUARTER_HOUR}
      largeStep={60}
      minStepsBetweenThumbs={1}
      value={[current.openMinute, current.closeMinute]}
      thumbLabels={[`${label} start`, `${label} end`]}
      format={clockOf}
      onValueChange={(value: readonly number[]) => {
        drag({ providerId: provider.id, index, windows: draggedTo(value) });
      }}
      onValueCommit={(value: readonly number[]) => {
        commit(provider, draggedTo(value));
      }}
    />
  );
}

function ConflictBanner({
  row: { provider, settled, draft },
  editor: { hours, scope, lock, rescheduleNext },
  conflicts,
  onKeep,
}: Readonly<{
  row: HoursRowView;
  editor: HoursEditor;
  conflicts: readonly DayHoursConflict[];
  onKeep: () => void;
}>) {
  const keep = keepChoice(settled, draft, provider, scope, hours.weekday, lock);
  const first = conflicts.at(0);
  if (first === undefined) return null;
  const doctor = shortName(provider.name);
  const movable = conflicts.find((conflict) => conflict.date === hours.date);
  const shown = conflicts.slice(0, 3);
  const more = conflicts.length - shown.length;
  const when =
    first.date === hours.date
      ? `at ${practiceTime(first.startsAt)}`
      : `${monthDay(first.date)} at ${practiceTime(first.startsAt)}`;

  return (
    <div
      className="my-1.5 flex items-center gap-4 rounded-[10px] border border-[color-mix(in_srgb,var(--wgi-attention-ink)_30%,transparent)] bg-(--wgi-attention-fill) px-3.5 py-2.5 text-[0.8125rem] leading-[1.4] text-wgi-name"
      role="alert"
    >
      {conflicts.length === 1 ? (
        <p className="m-0 min-w-0 flex-1">
          <Patient>{first.patientName}</Patient> is booked {when} with {doctor}. Move{" "}
          <Patient>{firstName(first.patientName)}</Patient> first, or {keep.phrase}.
        </p>
      ) : (
        <div className="min-w-0 flex-1">
          <p className="m-0">{`${String(conflicts.length)} visits with ${doctor} fall outside these hours. Move them first, or ${keep.phrase}.`}</p>
          <ul className="mt-1 mb-0 list-disc pl-[1.125rem]">
            {shown.map((conflict) => (
              <li key={conflict.id}>
                <Patient>{conflict.patientName}</Patient> · {shortDate(conflict.date)},{" "}
                {practiceTime(conflict.startsAt)}
              </li>
            ))}
            {more > 0 ? <li>{`and ${String(more)} more`}</li> : null}
          </ul>
        </div>
      )}
      <div className="flex flex-none items-center gap-3">
        <Button variant="outline" size="sm" className="bg-white" onClick={onKeep}>
          {keep.button}
        </Button>
        {movable === undefined ? null : (
          <DialogClose
            className="wgi-hours-reschedule"
            onClick={() => {
              rescheduleNext(movable.id);
            }}
          >
            Reschedule <Patient>{firstName(movable.patientName)}</Patient> ›
          </DialogClose>
        )}
      </div>
    </div>
  );
}
