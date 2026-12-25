"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, startTransition, use, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { toast } from "sonner";

import { keepTabInDialog } from "@/design/dialog-focus";
import { Calendar, ChevronDown, Clock, MapPin, Repeat } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/design/ui/menu";
import { PopoverContainer } from "@/design/ui/popover-behavior";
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
import { HelpButton } from "@/portal/parts/shell/help-button";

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
  const [open, setOpen] = useState<{ readonly hours: DayHours; readonly instant: boolean } | null>(
    null,
  );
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
      <button
        type="button"
        className="wgi-schedule-today wgi-hours-pill"
        aria-haspopup="dialog"
        aria-busy={reading || undefined}
        onPointerEnter={() => {
          void read();
        }}
        onFocus={() => {
          void read();
        }}
        onClick={(event) => {
          if (reading) return;
          const instant = event.detail === 0;
          setReading(true);
          startTransition(async () => {
            try {
              const outcome = await read();
              early.current = null;
              if (outcome.ok) setOpen({ hours: outcome, instant });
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
      </button>
      {open === null ? null : (
        <HoursSheet
          key={open.hours.observedAt}
          hours={open.hours}
          instant={open.instant}
          onClosed={(appointmentId) => {
            setOpen(null);
            if (appointmentId !== null) onReschedule(appointmentId);
          }}
        />
      )}
    </>
  );
}

/* ---- Talking to the server ---- */

type Saved = SavedChange & { readonly changeId: string; readonly version: number };

interface SaveResult {
  readonly saved: readonly Saved[];
  readonly failure: string | null;
  readonly conflict: {
    readonly providerId: string;
    readonly conflicts: readonly DayHoursConflict[];
  } | null;
}

async function submitDayHours(
  hours: Readonly<DayHours>,
  provider: Readonly<DayHoursProvider>,
  scope: DayHoursScope,
  windows: readonly HoursWindow[],
  dryRun: boolean,
) {
  return setDayHours({
    idempotencyKey: crypto.randomUUID(),
    command: {
      providerId: provider.id,
      date: hours.date,
      scope,
      windows,
      expectedVersion: provider.version,
      dryRun,
    },
  });
}

async function askDryRun(
  hours: Readonly<DayHours>,
  provider: Readonly<DayHoursProvider>,
  scope: DayHoursScope,
  windows: readonly HoursWindow[],
): Promise<RowCheck> {
  try {
    const outcome = await submitDayHours(hours, provider, scope, windows, true);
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
  sending: readonly {
    readonly provider: DayHoursProvider;
    readonly windows: readonly HoursWindow[];
  }[],
): Promise<SaveResult> {
  const saved: Saved[] = [];
  try {
    for (const { provider, windows } of sending) {
      const outcome = await submitDayHours(hours, provider, scope, windows, false);
      if (!outcome.ok)
        return {
          saved,
          failure: hoursFailureMessage(outcome.code),
          conflict:
            "conflicts" in outcome
              ? { providerId: provider.id, conflicts: outcome.conflicts }
              : null,
        };
      if (outcome.changeId !== undefined)
        saved.push({
          provider,
          windows,
          openCount: outcome.openCount,
          changeId: outcome.changeId,
          version: outcome.version,
        });
    }
  } catch {
    return { saved, failure: SEND_FAILED, conflict: null };
  }
  return { saved, failure: null, conflict: null };
}

function raiseUndo(
  hours: Readonly<DayHours>,
  saved: readonly Saved[],
  scope: DayHoursScope,
  refresh: () => void,
) {
  const keys = saved.map(() => crypto.randomUUID());
  showUndoToast({
    headline: savedHeadline(scope, hours),
    detail: savedDetail(saved, scope, hours),
    undo: async (): Promise<UndoResult> => {
      for (const [at, change] of saved.toReversed().entries()) {
        const outcome = await undoDayHours({
          idempotencyKey: keys[at] ?? crypto.randomUUID(),
          changeId: change.changeId,
          expectedVersion: change.version,
        });
        if (!outcome.ok) return { ok: false, message: undoFailureMessage(outcome.code) };
      }
      return { ok: true, message: "The hours are back as they were" };
    },
    onSettled: refresh,
  });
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
  const dialog = useRef<HTMLDialogElement>(null);
  const sent = useRef(new Map<string, number>());
  const waiting = useRef(new Map<string, number>());
  const [scope, setScope] = useState<DayHoursScope>("date");
  const [lines, setLines] = useState<Readonly<Record<string, HoursLine | undefined>>>({});
  const [live, setLive] = useState<LiveDrag | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = lockMinute(hours);

  const lineOf = (providerId: string) => lines[lineKey(scope, providerId)];
  const amend = (line: string, change: HoursLine) => {
    setLines((all) => ({ ...all, [line]: { ...all[line], ...change } }));
  };
  const draftOf = (provider: Readonly<DayHoursProvider>) =>
    lineOf(provider.id)?.draft ?? baselineOf(provider, scope);
  const changed = hours.providers.filter(
    (provider) => !sameWindows(draftOf(provider), baselineOf(provider, scope)),
  );
  const ready =
    changed.length > 0 &&
    changed.every((provider) => lineOf(provider.id)?.check?.state === "ok") &&
    !saving;

  function close(rescheduleId: string | null, keyed: boolean) {
    for (const timer of waiting.current.values()) window.clearTimeout(timer);
    const node = dialog.current;
    if (node === null) {
      onClosed(rescheduleId);
      return;
    }
    node.toggleAttribute("data-instant", keyed || node.hasAttribute("data-instant"));
    node.close();
    void Promise.allSettled(node.getAnimations().map(async (animation) => animation.finished)).then(
      () => {
        onClosed(rescheduleId);
      },
    );
  }

  function check(provider: Readonly<DayHoursProvider>, windows: readonly HoursWindow[]) {
    const atScope = scope;
    const line = lineKey(atScope, provider.id);
    const ask = (sent.current.get(line) ?? 0) + 1;
    sent.current.set(line, ask);
    window.clearTimeout(waiting.current.get(line));
    if (sameWindows(windows, baselineOf(provider, atScope))) {
      amend(line, { check: undefined });
      return;
    }
    const answer = (next: RowCheck) => {
      if (ask !== sent.current.get(line)) return;
      amend(line, next.state === "ok" ? { check: next, settled: windows } : { check: next });
    };
    answer({ state: "checking" });
    waiting.current.set(
      line,
      window.setTimeout(() => {
        startTransition(async () => {
          answer(await askDryRun(hours, provider, atScope, windows));
        });
      }, CHECK_PAUSE),
    );
  }

  function commit(provider: Readonly<DayHoursProvider>, next: readonly HoursWindow[]) {
    const windows = keepPast(next, provider.windows, lock);
    setLive(null);
    setError(null);
    amend(lineKey(scope, provider.id), { draft: windows });
    check(provider, windows);
  }

  function save() {
    if (!ready) return;
    const atScope = scope;
    const sending = changed.map((provider) => ({ provider, windows: draftOf(provider) }));
    setSaving(true);
    setError(null);
    startTransition(async () => {
      const { saved, failure, conflict } = await saveInTurn(hours, atScope, sending);
      setSaving(false);
      if (conflict !== null)
        amend(lineKey(atScope, conflict.providerId), {
          check: { state: "conflict", conflicts: conflict.conflicts },
        });
      if (saved.length === 0) {
        setError(failure ?? SEND_FAILED);
        return;
      }
      router.refresh();
      raiseUndo(hours, saved, atScope, () => {
        router.refresh();
      });
      if (failure !== null) toast.error(failure);
      close(null, false);
    });
  }

  return {
    dialog,
    scope,
    lock,
    live,
    saving,
    error,
    ready,
    changed,
    draftOf,
    settledOf: (provider: Readonly<DayHoursProvider>) =>
      lineOf(provider.id)?.settled ?? baselineOf(provider, scope),
    checkOf: (providerId: string) => lineOf(providerId)?.check,
    chooseScope: (next: DayHoursScope) => {
      setLive(null);
      setError(null);
      setScope(next);
    },
    drag: (providerId: string, index: number, windows: readonly HoursWindow[]) => {
      setLive({ providerId, index, windows });
    },
    commit,
    save,
    close,
  };
}

type HoursEditor = ReturnType<typeof useHoursEditor>;

interface HoursSheetContextValue {
  readonly hours: DayHours;
  readonly span: MinuteSpan;
  readonly now: number | null;
  readonly editor: HoursEditor;
}

const HoursSheetContext = createContext<HoursSheetContextValue | null>(null);

function useHoursSheet(): HoursSheetContextValue {
  const value = use(HoursSheetContext);
  if (value === null) throw new Error("HoursSheet parts must render inside HoursSheet.");
  return value;
}

/* ---- The sheet ---- */

function subtitleOf(
  editor: Readonly<HoursEditor>,
  hours: Readonly<DayHours>,
  added: readonly DayHoursProvider[],
): string {
  const one = added.length === 1 ? added.at(0) : undefined;
  const answer = one === undefined ? undefined : editor.checkOf(one.id);
  if (one !== undefined && answer?.state === "ok")
    return addedLine(one.name, editor.scope, hours, answer.openCount);
  return closedLine(hours, editor.lock) ?? DRAG_HINT;
}

function HoursSheet({
  hours,
  instant,
  onClosed,
}: Readonly<{
  hours: DayHours;
  instant: boolean;
  onClosed: (rescheduleId: string | null) => void;
}>) {
  const editor = useHoursEditor(hours, onClosed);
  const { scope, lock } = editor;
  const titleId = `${hours.date}-hours-title`;
  const span = useMemo(() => sheetSpan(hours.locations), [hours.locations]);
  const now = scope === "date" ? nowMinute(hours) : null;
  const sheetContext = useMemo(() => ({ hours, span, now, editor }), [hours, span, now, editor]);
  const added = editor.changed.filter(
    (provider) =>
      baselineOf(provider, scope).length === 0 && worksAhead(editor.draftOf(provider), lock),
  );
  const addedIds = new Set(added.map((provider) => provider.id));
  const groups = hours.locations.flatMap((place) => {
    const providers = hours.providers.filter(
      (provider) => homeOf(provider, hours.locations) === place.id,
    );
    return providers.length > 0 ? [{ place, providers }] : [];
  });

  return (
    <dialog
      ref={(node) => {
        editor.dialog.current = node;
        if (node !== null && !node.open) {
          node.toggleAttribute("data-instant", instant);
          node.showModal();
        }
      }}
      aria-modal="true"
      aria-labelledby={titleId}
      className="portal-confirm-dialog wgi-hours-sheet"
      onKeyDown={(event) => {
        keepTabInDialog(event, "[tabindex]");
      }}
      onClickCapture={(event) => {
        event.currentTarget.toggleAttribute("data-instant", event.detail === 0);
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (event.currentTarget.querySelector('[data-slot="popover-content"][data-open]')) return;
        editor.close(null, true);
      }}
    >
      <PopoverContainer value={editor.dialog}>
        <HoursSheetContext value={sheetContext}>
          <header className="wgi-hours-head">
            <h2 id={titleId} className="portal-confirm-dialog-title">
              Hours for {shortDate(hours.date).split(",").at(0)}, {longDate(hours.date)}
            </h2>
            <p className="wgi-hours-subtitle" aria-live="polite">
              {subtitleOf(editor, hours, added)}
            </p>
          </header>
          <ScopeBand />
          <div className="wgi-hours-rows">
            <HoursRuler />
            {groups.map(({ place, providers }) => (
              <section key={place.id} className="wgi-hours-group" aria-label={placeName(place)}>
                <h3 className="wgi-hours-group-head">
                  <span className="wgi-hours-group-name">{placeName(place)}</span>
                  {`${String(providers.filter((provider) => editor.draftOf(provider).length > 0 && rowAway(provider, scope, span) === undefined).length)} of ${String(providers.length)} working`}
                </h3>
                {providers.map((provider) => (
                  <HoursRow
                    key={provider.id}
                    provider={provider}
                    isAdded={addedIds.has(provider.id)}
                  />
                ))}
              </section>
            ))}
          </div>
          <HoursFoot />
        </HoursSheetContext>
      </PopoverContainer>
    </dialog>
  );
}

function ScopeBand() {
  const { hours, editor } = useHoursSheet();
  const line = scopeLine(editor.scope, hours);
  return (
    <div className="wgi-hours-scope">
      <SegmentedControl<DayHoursScope>
        aria-label="Which days"
        options={scopeOptions(longDay(hours.weekday))}
        value={editor.scope}
        className="wgi-hours-scope-switch"
        onValueChange={editor.chooseScope}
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
  const { hours, editor } = useHoursSheet();
  const settingsFor = editor.changed.at(0) ?? hours.providers.at(0);
  return (
    <footer className="wgi-hours-foot">
      <HelpButton
        topic="changing-hours-one-day"
        values={{ date: shortDate(hours.date), weekday: longDay(hours.weekday) }}
      />
      {settingsFor === undefined ? null : (
        <Link
          href={`/admin/settings/providers?provider=${settingsFor.id}`}
          className="wgi-hours-settings-link"
        >
          Weekly hours and time off are in Settings ›
        </Link>
      )}
      {editor.error === null ? null : (
        <p className="wgi-hours-error" role="alert">
          {editor.error}
        </p>
      )}
      <div className="wgi-hours-actions">
        <Button
          variant="outline"
          onClick={(event) => {
            editor.close(null, event.detail === 0);
          }}
        >
          Cancel
        </Button>
        <Button
          disabled={!editor.ready}
          aria-busy={editor.saving || undefined}
          onClick={editor.save}
        >
          {editor.saving ? "Saving…" : saveLabel(editor.scope, hours)}
        </Button>
      </div>
    </footer>
  );
}

/* ---- A provider's row ---- */

function HoursRow({
  provider,
  isAdded,
}: Readonly<{ provider: DayHoursProvider; isAdded: boolean }>) {
  const { span, editor } = useHoursSheet();
  const draft = editor.draftOf(provider);
  const live = editor.live?.providerId === provider.id ? editor.live : null;
  const rowCheck = editor.checkOf(provider.id);
  const shown = live === null ? draft : live.windows;
  const working = draft.length > 0;
  const conflict = rowCheck?.state === "conflict" ? rowCheck : null;
  const nameId = `${provider.id}-hours-name`;
  const away = rowAway(provider, editor.scope, span);
  const track = useRef<HTMLDivElement>(null);

  return (
    <>
      <div
        className="wgi-hours-row"
        data-off={working ? undefined : ""}
        data-away={away === undefined ? undefined : ""}
        data-added={isAdded ? "" : undefined}
        data-conflict={conflict === null ? undefined : ""}
      >
        <RowWho
          provider={provider}
          nameId={nameId}
          working={working}
          shown={shown}
          away={away}
          isAdded={isAdded}
        />
        <RowTrack
          provider={provider}
          trackRef={track}
          working={working}
          away={away !== undefined}
          shown={shown}
          live={live}
          showWas={live !== null || conflict !== null}
        />
        <RowSwitch provider={provider} nameId={nameId} away={away !== undefined} />
      </div>
      {conflict === null ? null : (
        <ConflictBanner
          provider={provider}
          conflicts={conflict.conflicts}
          onKeep={() => {
            editor.commit(provider, editor.settledOf(provider));
            requestAnimationFrame(() => {
              const ends = track.current?.querySelectorAll<HTMLInputElement>("input[type=range]");
              (ends === undefined ? undefined : [...ends].at(-1))?.focus();
            });
          }}
        />
      )}
      {rowCheck?.state === "refused" ? (
        <p className="wgi-hours-refused" role="alert">
          {rowCheck.message}
        </p>
      ) : null}
    </>
  );
}

function subLine(
  provider: Readonly<DayHoursProvider>,
  shown: readonly HoursWindow[],
  working: boolean,
  scope: DayHoursScope,
  away: DayHoursProvider["timeOff"][number] | undefined,
) {
  if (away !== undefined) return timeOffLine(away);
  if (!working) return usualLine(provider);
  const partial = scope === "date" ? provider.timeOff.at(0) : undefined;
  return partial === undefined
    ? hoursWords(shown)
    : `${hoursWords(shown)} · ${timeOffLine(partial)}`;
}

function RowSwitch({
  provider,
  nameId,
  away,
}: Readonly<{ provider: DayHoursProvider; nameId: string; away: boolean }>) {
  const { hours, editor } = useHoursSheet();
  const { lock } = editor;
  const draft = editor.draftOf(provider);
  const awayId = `${provider.id}-hours-away`;
  const canWork = switchedOn(provider, hours.locations, lock).some(
    (window) => lock === null || window.closeMinute > lock,
  );
  const workingAhead = worksAhead(draft, lock);
  return (
    <>
      <Switch
        checked={workingAhead}
        disabled={away || (!canWork && !workingAhead)}
        aria-labelledby={nameId}
        aria-describedby={away ? awayId : undefined}
        onCheckedChange={(on: boolean) => {
          editor.commit(
            provider,
            on ? switchedOn(provider, hours.locations, lock) : keepPast([], provider.windows, lock),
          );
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

function RowWho({
  provider,
  nameId,
  working,
  shown,
  away,
  isAdded,
}: Readonly<{
  provider: DayHoursProvider;
  nameId: string;
  working: boolean;
  shown: readonly HoursWindow[];
  away: DayHoursProvider["timeOff"][number] | undefined;
  isAdded: boolean;
}>) {
  const { hours, editor } = useHoursSheet();
  const draft = editor.draftOf(provider);
  const place = hours.locations.find((location) => location.id === draft.at(0)?.locationId);
  return (
    <div className="wgi-hours-who">
      <span id={nameId} className="wgi-hours-name">
        {provider.name}
      </span>
      {isAdded ? (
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
                editor.commit(provider, movedTo(draft, id, provider, hours.locations, editor.lock));
              }}
            >
              {hours.locations.map((location) => (
                <MenuRadioItem
                  key={location.id}
                  value={location.id}
                  closeOnClick
                  disabled={officeHours(location) === null}
                >
                  <span className="truncate">{placeName(location)}</span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      ) : (
        <span className="wgi-hours-sub">
          {subLine(provider, shown, working, editor.scope, away)}
        </span>
      )}
    </div>
  );
}

function RowTrack({
  provider,
  trackRef,
  working,
  away,
  shown,
  live,
  showWas,
}: Readonly<{
  provider: DayHoursProvider;
  trackRef: RefObject<HTMLDivElement | null>;
  working: boolean;
  away: boolean;
  shown: readonly HoursWindow[];
  live: LiveDrag | null;
  showWas: boolean;
}>) {
  const { hours, span, now, editor } = useHoursSheet();
  const draft = editor.draftOf(provider);
  const stranded = strandedIds(provider, shown);
  return (
    <div ref={trackRef} className="wgi-hours-track" style={hourLines(span)}>
      {now !== null && now > span.open ? (
        <span className="wgi-hours-past" style={barStyle(span, span.open, now)} />
      ) : null}
      {working || away ? null : (
        <span className="wgi-hours-off">{offText(editor.scope, hours.weekday)}</span>
      )}
      {showWas
        ? editor
            .settledOf(provider)
            .map((window) => (
              <span
                key={`was-${String(window.openMinute)}`}
                aria-hidden="true"
                className="wgi-hours-was"
                style={barStyle(span, window.openMinute, window.closeMinute)}
              />
            ))
        : null}
      {away
        ? null
        : draft.map((window, index) => (
            <WindowBar
              // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- a day's windows are positional: the first stays the first while its ends are dragged, and keying by its minutes would remount the slider under the pointer
              key={index}
              provider={provider}
              index={index}
              window={window}
              current={shown.at(index) ?? window}
              draft={draft}
            />
          ))}
      {editor.scope === "date"
        ? provider.timeOff.map((entry) => (
            <span
              key={`${String(entry.startMinute)}-${String(entry.endMinute)}`}
              aria-hidden="true"
              className="wgi-hours-away"
              style={barStyle(span, entry.startMinute, entry.endMinute)}
            />
          ))
        : null}
      {live === null ? null : <DragPill span={span} live={live} draft={draft} />}
      {editor.scope === "date"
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

function windowsWith(
  draft: readonly HoursWindow[],
  index: number,
  [open, close]: readonly [number, number],
): HoursWindow[] {
  return draft.map((window, at) =>
    at === index ? { ...window, openMinute: open, closeMinute: close } : window,
  );
}

function clampEnds(
  window: Readonly<HoursWindow>,
  value: readonly number[],
  lock: number | null,
): [number, number] {
  const [open = 0, close = 0] = value;
  if (lock !== null && window.openMinute < lock)
    return [window.openMinute, Math.max(close, lock, window.openMinute + QUARTER_HOUR)];
  return [open, close];
}

function WindowBar({
  provider,
  index,
  window,
  current,
  draft,
}: Readonly<{
  provider: DayHoursProvider;
  index: number;
  window: HoursWindow;
  current: HoursWindow;
  draft: readonly HoursWindow[];
}>) {
  const { hours, span, editor } = useHoursSheet();
  const { lock } = editor;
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
  const range = windowRange(draft, index, hours.locations, lock);
  const min = Math.max(span.open, Math.min(range.open, window.openMinute));
  const max = Math.min(span.close, Math.max(range.close, window.closeMinute));
  return (
    <Slider
      tone="hours"
      className="wgi-hours-slider"
      style={barStyle(span, min, max)}
      min={min}
      max={max}
      step={QUARTER_HOUR}
      largeStep={60}
      minStepsBetweenValues={1}
      value={[current.openMinute, current.closeMinute]}
      thumbLabel={(thumb) => `${label} ${thumb === 0 ? "start" : "end"}`}
      thumbValueText={(minute) => clockOf(minute)}
      onValueChange={(value: readonly number[]) => {
        editor.drag(provider.id, index, windowsWith(draft, index, clampEnds(window, value, lock)));
      }}
      onValueCommitted={(value: readonly number[]) => {
        editor.commit(provider, windowsWith(draft, index, clampEnds(window, value, lock)));
      }}
    />
  );
}

function DragPill({
  span,
  live,
  draft,
}: Readonly<{ span: MinuteSpan; live: LiveDrag; draft: readonly HoursWindow[] }>) {
  const now = live.windows.at(live.index);
  const was = draft.at(live.index);
  if (now === undefined) return null;
  const ends = was === undefined || now.closeMinute !== was.closeMinute;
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
  provider,
  conflicts,
  onKeep,
}: Readonly<{
  provider: DayHoursProvider;
  conflicts: readonly DayHoursConflict[];
  onKeep: () => void;
}>) {
  const { hours, editor } = useHoursSheet();
  const keep = keepChoice(
    editor.settledOf(provider),
    editor.draftOf(provider),
    provider,
    editor.scope,
    hours.weekday,
    editor.lock,
  );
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
          <button
            type="button"
            className="wgi-hours-reschedule"
            onClick={() => {
              editor.close(movable.id, false);
            }}
          >
            Reschedule <Patient>{firstName(movable.patientName)}</Patient> ›
          </button>
        )}
      </div>
    </div>
  );
}
