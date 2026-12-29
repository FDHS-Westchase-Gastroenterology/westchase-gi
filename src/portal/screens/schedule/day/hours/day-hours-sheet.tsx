"use client";

import { toast } from "@ui-sdk/react/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, startTransition, use, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";

import { Calendar, ChevronDown, Clock, MapPin, Repeat } from "@/design/icons";
import { Button, PlainButton } from "@/design/ui/button";
import { Dialog, DialogClose, DialogTitle } from "@/design/ui/dialog";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/design/ui/menu";
import { SegmentedControl } from "@/design/ui/segmented-control";
import type { SegmentedControlOption } from "@/design/ui/segmented-control";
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
  rulerLabels,
  shortName,
} from "@/domains/scheduling/hours";
import type { MinuteSpan } from "@/domains/scheduling/hours";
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

/* The Day view's Hours sheet (issue #353; Figma page 02, H1–H4): every bookable provider's hours
   on the viewed day as bars on one ruler, with dry-run conflict checks and version-checked Undo. */

interface LiveDrag {
  readonly providerId: string;
  readonly index: number;
  readonly windows: readonly HoursWindow[];
}

function scopeOptions(weekday: string): readonly SegmentedControlOption<DayHoursScope>[] {
  return [
    { value: "date", label: "This day only", icon: <Calendar aria-hidden="true" /> },
    { value: "weekday_from", label: `Every ${weekday}`, icon: <Repeat aria-hidden="true" /> },
  ];
}

const READ_FAILED = "The hours couldn't be read. Try again.";
const SEND_FAILED = "The hours couldn't be saved. Check the schedule and try again.";
const DRAG_HINT = "Drag the ends of a bar to change a provider’s hours.";
const PREFETCH_MS = 30_000;
const CHECK_PAUSE = 250;
const longDate = calendarFormat({ month: "long", day: "numeric" });

/* ---- The Hours pill ---- */

export function HoursButton({
  date,
  onReschedule,
}: Readonly<{ date: string; onReschedule: (appointmentId: string) => void }>) {
  const [hours, setHours] = useState<DayHours | null>(null);
  const [reading, setReading] = useState(false);
  const early = useRef<{
    readonly date: string;
    readonly at: number;
    readonly read: Promise<DayHoursOutcome>;
  } | null>(null);

  async function read(): Promise<DayHoursOutcome> {
    const started = early.current;
    if (started?.date === date && Date.now() - started.at < PREFETCH_MS) return started.read;
    const next = readDayHoursFor(date);
    next.catch(() => undefined);
    early.current = { date, at: Date.now(), read: next };
    return next;
  }

  return (
    <>
      <PlainButton
        className="wgi-schedule-today wgi-hours-pill"
        aria-haspopup="dialog"
        aria-busy={reading || undefined}
        onPointerEnter={() => {
          void read();
        }}
        onFocus={() => {
          void read();
        }}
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
        <span className="wgi-hours-pill-word">Hours</span>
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

/* ---- Talking to the server ---- */

type Saved = SavedChange & { readonly changeId: string; readonly version: string };

function dayHoursCommand(
  hours: Readonly<DayHours>,
  scope: DayHoursScope,
  provider: Readonly<DayHoursProvider>,
  windows: readonly HoursWindow[],
  dryRun: boolean,
) {
  return {
    providerId: provider.id,
    date: hours.date,
    scope,
    windows,
    expectedVersion: provider.version,
    dryRun,
  };
}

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

/** Saves one provider after another and stops at the first refusal. */
async function saveInTurn(
  hours: Readonly<DayHours>,
  scope: DayHoursScope,
  rows: readonly {
    readonly provider: DayHoursProvider;
    readonly draft: readonly HoursWindow[];
  }[],
) {
  const saved: Saved[] = [];
  for (const { provider, draft: windows } of rows) {
    const command = dayHoursCommand(hours, scope, provider, windows, false);
    const outcome = await confirmSave(async (idempotencyKey) =>
      setDayHours({ idempotencyKey, command }),
    );
    if (!outcome.ok) return { saved, refused: { provider, outcome } };
    if (outcome.changeId !== undefined)
      saved.push({
        provider,
        windows,
        openCount: outcome.openCount,
        changeId: outcome.changeId,
        version: outcome.version,
      });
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

/* ---- The sheet's state ---- */

function barStyle(span: Readonly<MinuteSpan>, open: number, close: number): CSSProperties {
  const left = rulerAt(span, Math.max(open, span.open));
  const right = rulerAt(span, Math.min(close, span.close));
  return { left: `${String(left)}%`, width: `${String(Math.max(0, right - left))}%` };
}

function hourLines(span: Readonly<MinuteSpan>): CSSProperties {
  return { backgroundSize: `${String(6000 / (span.close - span.open))}% 100%` };
}

interface HoursLine {
  readonly draft?: readonly HoursWindow[];
  readonly settled?: readonly HoursWindow[];
  readonly check?: RowCheck;
}

function lineKey(scope: DayHoursScope, providerId: string): string {
  return `${scope}:${providerId}`;
}

function useHoursEditor(
  hours: Readonly<DayHours>,
  onClosed: (rescheduleId: string | null) => void,
) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  /* The visit to move once the sheet has left. */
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
      if (refused !== null && "conflicts" in refused.outcome)
        amend(lineKey(scope, refused.provider.id), {
          check: { state: "conflict", conflicts: refused.outcome.conflicts },
        });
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

const HoursSheetContext = createContext<HoursEditor | null>(null);

function useHoursSheet(): HoursEditor {
  const value = use(HoursSheetContext);
  if (value === null) throw new Error("HoursSheet parts must render inside HoursSheet.");
  return value;
}

/* ---- The sheet ---- */

function subtitleOf({ hours, scope, lock, rows }: Readonly<HoursEditor>): string {
  const added = rows.filter((row) => row.isAdded);
  const one = added.length === 1 ? added.at(0) : undefined;
  if (one?.check?.state === "ok")
    return addedLine(one.provider.name, scope, hours, one.check.openCount);
  return closedLine(hours, lock) ?? DRAG_HINT;
}

function HoursSheet({
  hours,
  onClosed,
}: Readonly<{
  hours: DayHours;
  onClosed: (rescheduleId: string | null) => void;
}>) {
  const editor = useHoursEditor(hours, onClosed);
  const groups = hours.locations.flatMap((place) => {
    const rows = editor.rows.filter((row) => homeOf(row.provider, hours.locations) === place.id);
    const working = rows.filter((row) => row.draft.length > 0 && row.away === undefined);
    return rows.length > 0 ? [{ place, rows, working: working.length }] : [];
  });

  return (
    <Dialog dismissible={!editor.saving} closeOnOutsidePress={false} {...editor.dialog}>
      <PortalDialogContent className="wgi-hours-sheet">
        <HoursSheetContext value={editor}>
          <header className="wgi-hours-head">
            <DialogTitle className="portal-confirm-dialog-title">
              Hours for {shortDate(hours.date).split(",").at(0)}, {longDate(hours.date)}
            </DialogTitle>
            <p className="wgi-hours-subtitle" aria-live="polite">
              {subtitleOf(editor)}
            </p>
          </header>
          <ScopeBand />
          <div className="wgi-hours-rows">
            <HoursRuler />
            {groups.map(({ place, rows, working }) => (
              <section key={place.id} className="wgi-hours-group" aria-label={placeName(place)}>
                <h3 className="wgi-hours-group-head">
                  <span className="wgi-hours-group-name">{placeName(place)}</span>
                  {`${String(working)} of ${String(rows.length)} working`}
                </h3>
                {rows.map((row) => (
                  <HoursRow key={row.provider.id} row={row} />
                ))}
              </section>
            ))}
          </div>
          <HoursFoot />
        </HoursSheetContext>
      </PortalDialogContent>
    </Dialog>
  );
}

function ScopeBand() {
  const { hours, scope, saving, chooseScope } = useHoursSheet();
  const line = scopeLine(scope, hours);
  return (
    <div className="wgi-hours-scope">
      <SegmentedControl<DayHoursScope>
        aria-label="Which days"
        options={scopeOptions(longDay(hours.weekday))}
        value={scope}
        disabled={saving}
        className="wgi-hours-scope-switch"
        onValueChange={chooseScope}
      />
      <p className="wgi-hours-scope-line">
        {line.lead === "" ? null : <strong>{line.lead}</strong>}
        {line.rest}
      </p>
    </div>
  );
}

function HoursRuler() {
  const { span, now } = useHoursSheet();
  return (
    <div aria-hidden="true" className="wgi-hours-ruler">
      <span className="wgi-hours-ruler-marks">
        {rulerLabels(span.open + 60, span.close).map(({ minute, label }) => (
          <span key={minute} style={{ left: `${String(rulerAt(span, minute))}%` }}>
            {label}
          </span>
        ))}
        {now !== null && now > span.open && now < span.close ? (
          <span className="wgi-hours-now-tick" style={{ left: `${String(rulerAt(span, now))}%` }} />
        ) : null}
      </span>
    </div>
  );
}

function HoursFoot() {
  const { hours, scope, rows, error, ready, saving, save } = useHoursSheet();
  const settingsFor = rows.find((row) => row.isChanged) ?? rows.at(0);
  return (
    <footer className="wgi-hours-foot">
      <HelpButton
        topic="changing-hours-one-day"
        values={{ date: shortDate(hours.date), weekday: longDay(hours.weekday) }}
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
        <p className="wgi-hours-error" role="alert">
          {error}
        </p>
      )}
      <div className="wgi-hours-actions">
        <DialogClose disabled={saving} render={<Button variant="outline" />}>
          Cancel
        </DialogClose>
        <Button disabled={!ready} aria-busy={saving || undefined} onClick={save}>
          {saving ? "Saving…" : saveLabel(scope, hours)}
        </Button>
      </div>
    </footer>
  );
}

/* ---- A provider's row ---- */

function HoursRow({ row }: Readonly<{ row: HoursRowView }>) {
  const { commit } = useHoursSheet();
  const { provider, check } = row;
  const conflict = check?.state === "conflict" ? check : null;
  const nameId = `${provider.id}-hours-name`;
  const track = useRef<HTMLDivElement>(null);

  return (
    <>
      <div
        className="wgi-hours-row"
        data-off={row.draft.length > 0 ? undefined : ""}
        data-away={row.away === undefined ? undefined : ""}
        data-added={row.isAdded ? "" : undefined}
        data-conflict={conflict === null ? undefined : ""}
      >
        <RowWho row={row} nameId={nameId} />
        <RowTrack row={row} trackRef={track} />
        <RowSwitch row={row} nameId={nameId} />
      </div>
      {conflict === null ? null : (
        <ConflictBanner
          row={row}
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
        <p className="wgi-hours-refused" role="alert">
          {check.message}
        </p>
      ) : null}
    </>
  );
}

function RowSwitch({ row, nameId }: Readonly<{ row: HoursRowView; nameId: string }>) {
  const { hours, lock, commit } = useHoursSheet();
  const { provider } = row;
  const away = row.away !== undefined;
  const awayId = `${provider.id}-hours-away`;
  const whenOn = switchedOn(provider, hours.locations, lock);
  const working = worksAhead(row.draft, lock);
  return (
    <>
      <Switch
        checked={working}
        disabled={away || (whenOn.length === 0 && !working)}
        aria-labelledby={nameId}
        aria-describedby={away ? awayId : undefined}
        onCheckedChange={(on: boolean) => {
          commit(provider, on ? whenOn : []);
        }}
      />
      {away ? (
        <span id={awayId} className="sr-only">
          Time off is set in Settings
        </span>
      ) : null}
    </>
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

function RowWho({ row, nameId }: Readonly<{ row: HoursRowView; nameId: string }>) {
  const { hours, scope, lock, commit } = useHoursSheet();
  const { provider, draft } = row;
  const place = hours.locations.find((location) => location.id === draft.at(0)?.locationId);
  return (
    <div className="wgi-hours-who">
      <span id={nameId} className="wgi-hours-name">
        {provider.name}
      </span>
      {row.isAdded ? (
        <Menu>
          <MenuTrigger
            className="wgi-hours-place"
            aria-label={`${provider.name}'s office: ${place === undefined ? "none" : placeName(place)}`}
          >
            <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">{place === undefined ? "Office" : placeName(place)}</span>
            <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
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
      ) : (
        <span className="wgi-hours-sub">{subLine(row, scope)}</span>
      )}
    </div>
  );
}

function RowTrack({
  row,
  trackRef,
}: Readonly<{ row: HoursRowView; trackRef: RefObject<HTMLDivElement | null> }>) {
  const { hours, scope, span, now } = useHoursSheet();
  const { provider, draft, shown, away } = row;
  const stranded = strandedIds(provider, shown);
  return (
    <div ref={trackRef} className="wgi-hours-track" style={hourLines(span)}>
      {now !== null && now > span.open ? (
        <span className="wgi-hours-past" style={barStyle(span, span.open, now)} />
      ) : null}
      {draft.length > 0 || away !== undefined ? null : (
        <span className="wgi-hours-off">{offText(scope, hours.weekday)}</span>
      )}
      {row.live !== null || row.check?.state === "conflict"
        ? row.settled.map((window) => (
            <span
              key={`was-${String(window.openMinute)}`}
              aria-hidden="true"
              className="wgi-hours-was"
              style={barStyle(span, window.openMinute, window.closeMinute)}
            />
          ))
        : null}
      {away === undefined
        ? draft.map((window, index) => (
            // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- a day's windows are positional: the first stays the first while its ends are dragged, and keying by its minutes would remount the slider under the pointer
            <WindowBar key={index} row={row} index={index} window={window} />
          ))
        : null}
      {scope === "date"
        ? provider.timeOff.map((entry) => (
            <span
              key={`${String(entry.startMinute)}-${String(entry.endMinute)}`}
              aria-hidden="true"
              className="wgi-hours-away"
              style={barStyle(span, entry.startMinute, entry.endMinute)}
            />
          ))
        : null}
      <DragPill row={row} />
      {scope === "date"
        ? provider.bookings.map((booking) => (
            <span
              key={booking.id}
              aria-hidden="true"
              className="wgi-hours-tick"
              data-stranded={stranded.has(booking.id) ? "" : undefined}
              style={barStyle(span, practiceMinute(booking.startsAt), endMinute(booking.endsAt))}
            />
          ))
        : null}
    </div>
  );
}

function WindowBar({
  row: { provider, draft, shown },
  index,
  window,
}: Readonly<{ row: HoursRowView; index: number; window: HoursWindow }>) {
  const { hours, span, lock, drag, commit } = useHoursSheet();
  const label = `${provider.name}${draft.length > 1 ? `, window ${String(index + 1)}` : ""}`;
  if (lock !== null && window.closeMinute <= lock)
    return (
      <span
        className="wgi-hours-bar"
        style={barStyle(span, window.openMinute, window.closeMinute)}
        role="img"
        aria-label={`${label}: ${clockOf(window.openMinute)} to ${clockOf(window.closeMinute)}, passed`}
      />
    );
  const current = shown.at(index) ?? window;
  const { open: min, close: max } = windowRange(draft, index, window, hours.locations, span, lock);
  const draggedTo = ([open = 0, close = 0]: readonly number[]) => {
    const started = lock !== null && window.openMinute < lock;
    const moved: HoursWindow = {
      ...window,
      openMinute: started ? window.openMinute : open,
      closeMinute: started ? Math.max(close, lock, window.openMinute + QUARTER_HOUR) : close,
    };
    return draft.with(index, moved);
  };
  return (
    <Slider
      tone="hours"
      className="wgi-hours-slider"
      style={barStyle(span, min, max)}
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

function DragPill({ row: { live, draft } }: Readonly<{ row: HoursRowView }>) {
  const { span } = useHoursSheet();
  const now = live?.windows.at(live.index);
  if (live === null || now === undefined) return null;
  const ends = now.closeMinute !== draft.at(live.index)?.closeMinute;
  const minute = ends ? now.closeMinute : now.openMinute;
  return (
    <span
      aria-hidden="true"
      className="wgi-hours-pill-time"
      style={{ left: `${String(rulerAt(span, minute))}%` }}
    >
      {ends ? "Ends" : "Starts"} {clockOf(minute)}
    </span>
  );
}

/* ---- H2: a change that would strand a visit ---- */

function Patient({ children }: Readonly<{ children: ReactNode }>) {
  return <span data-ui-redact="patient-name">{children}</span>;
}

function conflictWhen(conflict: Readonly<DayHoursConflict>, hours: Readonly<DayHours>): string {
  const time = practiceTime(conflict.startsAt);
  return conflict.date === hours.date ? `at ${time}` : `${monthDay(conflict.date)} at ${time}`;
}

function ConflictBanner({
  row: { provider, settled, draft },
  conflicts,
  onKeep,
}: Readonly<{
  row: HoursRowView;
  conflicts: readonly DayHoursConflict[];
  onKeep: () => void;
}>) {
  const { hours, scope, lock, rescheduleNext } = useHoursSheet();
  const keep = keepChoice(settled, draft, provider, scope, hours.weekday, lock);
  const first = conflicts.at(0);
  if (first === undefined) return null;
  const doctor = shortName(provider.name);
  const movable = conflicts.find((conflict) => conflict.date === hours.date);
  const shown = conflicts.slice(0, 3);
  const more = conflicts.length - shown.length;
  return (
    <div className="wgi-hours-banner" role="alert">
      {conflicts.length === 1 ? (
        <p className="wgi-hours-banner-text">
          <Patient>{first.patientName}</Patient> is booked {conflictWhen(first, hours)} with{" "}
          {doctor}. Move <Patient>{firstName(first.patientName)}</Patient> first, or {keep.phrase}.
        </p>
      ) : (
        <div className="wgi-hours-banner-text">
          <p>
            {`${String(conflicts.length)} visits with ${doctor} fall outside these hours. Move them first, or ${keep.phrase}.`}
          </p>
          <ul className="wgi-hours-banner-list">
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
      <div className="wgi-hours-banner-actions">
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
