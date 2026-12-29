"use client";

import { useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import { Check } from "@/design/icons";
import { PlainButton } from "@/design/ui/button";
import type { PopoverController } from "@/design/ui/controllers";
import { PopoverTrigger } from "@/design/ui/popover";
import { QUARTER_HOUR } from "@/domains/scheduling/hours";
import { practiceTime } from "@/platform/time/week-calendar";
import { TypeIcon } from "@/portal/parts/shell/type-icon";
import type { WeekCardPayload } from "@/portal/screens/schedule/appointments/week-cards";
import { nowOffset } from "@/portal/screens/schedule/grid/week-hours";
import { useMinuteClock } from "@/portal/screens/schedule/navigation/schedule-toolbar";
import type { CssVars } from "@/portal/screens/schedule/navigation/schedule-toolbar";
import { useOpenRecordVisits } from "@/portal/screens/schedule/records/schedule-people";

import { DropMark, LiftedCard, useDayDrag } from "./day-drag";
import type { DayDrag, DayDropHandler } from "./day-drag";
import type {
  DayAppointmentCell,
  DayCell,
  DayColumn,
  DayOpenCell,
  ScheduleDay,
} from "./schedule-day-model";

import "@/portal/screens/schedule/schedule.css";
import "./schedule-day.css";

/* The day view's grid (issue #351; Figma Ypf9ohpRcGWF5C9T9bSvWW, page 02,
   S5, B6 and the keyboard frame): the hour gutter, then a column per
   provider working the date. Every block and open time opens the view's
   one card through `card`, the controller #345's week shares.

   - A scheduled visit offers Check in on its block from an hour before it
     starts until it ends, the window the server accepts; pointing at the
     block or focusing it shows the pill.
   - The day is one focus group: Tab enters it once, at the last block it
     left, and the arrows move through it. Return or
     Space opens the focused block's card, as a click does.
   - A scheduled visit that has not started can be dragged to another time
     or provider (day-drag.tsx); its block stays behind as a ghost and the
     column under the pointer says whether the card can land there.
   - The now line and the Check in window follow the browser's clock; the
     rest is the day read the server rendered. */

type DayMove = "up" | "down" | "left" | "right";

const ARROW_MOVES: Readonly<Partial<Record<string, DayMove>>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/** How far a cell is from a minute: zero when the minute falls inside it. */
function minuteDistance(cell: Readonly<DayCell>, minute: number): number {
  if (minute < cell.top) return cell.top - minute;
  if (minute >= cell.top + cell.height) return minute - (cell.top + cell.height) + 1;
  return 0;
}

/** The index of the cell an arrow move lands on, or `current` when there is nowhere to go. */
function nextCell(cells: readonly Readonly<DayCell>[], current: number, move: DayMove): number {
  const from = cells.at(current);
  if (from === undefined) return current;

  if (move === "up" || move === "down") {
    const step = move === "up" ? -1 : 1;
    for (let index = current + step; index >= 0 && index < cells.length; index += step)
      if (cells[index].lane === from.lane) return index;
    return current;
  }

  const lanes = [...new Set(cells.map((cell) => cell.lane))].toSorted((a, b) => a - b);
  const position = lanes.indexOf(from.lane) + (move === "left" ? -1 : 1);
  if (position < 0 || position >= lanes.length) return current;
  const lane = lanes[position];

  let best = current;
  let bestDistance = Infinity;
  cells.forEach((cell, index) => {
    if (cell.lane !== lane) return;
    const gap = minuteDistance(cell, from.top);
    if (gap < bestDistance) {
      best = index;
      bestDistance = gap;
    }
  });
  return best;
}

function place(values: Readonly<Record<`--${string}`, number>>): CssVars {
  return { ...values };
}

function cellKey(cell: Readonly<DayCell>): string {
  return cell.kind === "appointment" ? cell.id : cell.key;
}

function canCheckIn(cell: Readonly<DayAppointmentCell>, now: number | null): boolean {
  return (
    now !== null && cell.checkIn !== null && cell.checkIn.from <= now && now <= cell.checkIn.until
  );
}

interface DayGridProps {
  readonly view: ScheduleDay;
  readonly baseId: string;
  readonly card: PopoverController<WeekCardPayload>;
  /** The first arrow press: the view shows its keyboard hints. */
  readonly onArrow: () => void;
  readonly onCheckIn: (cell: DayAppointmentCell) => void;
  /** A dragged visit dropped where it can land. */
  readonly onMove: DayDropHandler;
  /** The visit whose Check in is in flight, if any. */
  readonly checking: string | null;
  /** The row under the grid: the hints, and who is not working. */
  readonly foot: ReactNode;
  /** What stands over the hours when there are no columns to show. */
  readonly overlay: ReactNode;
}

export function DayGrid(props: DayGridProps) {
  const { view, baseId, onArrow } = props;
  const now = useMinuteClock();
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const drag = useDayDrag({
    view,
    bodyRef,
    onLift: () => {
      props.card.close();
    },
    onDrop: props.onMove,
  });
  const { target } = drag;
  const activeIndex = Math.max(
    0,
    view.cells.findIndex((cell) => cellKey(cell) === activeKey),
  );
  const nowTop = now === null ? null : nowOffset(now, view.date, view.start, view.end);
  const style: CssVars = {
    "--dayview-columns": view.columns.length,
    "--dayview-height": view.end - view.start,
  };

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const move = ARROW_MOVES[event.key];
    if (move === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    onArrow();
    const index = nextCell(view.cells, activeIndex, move);
    const next = view.cells.at(index);
    if (next === undefined) return;
    setActiveKey(cellKey(next));
    document.getElementById(`${baseId}-${cellKey(next)}`)?.focus();
  }

  return (
    <div className="wgi-schedule-surface wgi-dayview-surface">
      <div className="wgi-dayview-scroll">
        <div className="wgi-dayview-grid" style={style}>
          <div className="wgi-dayview-heads" data-tour="day-providers">
            <span className="wgi-dayview-gutter-head" aria-hidden="true" />
            {view.columns.map((column) => (
              <ColumnHead key={column.providerId} column={column} />
            ))}
          </div>
          {/* The arrows move focus inside the group; Tab leaves it. */}
          <div
            role="group"
            aria-label={`${view.title} by provider`}
            ref={bodyRef}
            className="wgi-dayview-body"
            onKeyDown={onKeyDown}
          >
            <div className="wgi-dayview-gutter" aria-hidden="true">
              {view.hours.map((hour) => (
                <span
                  key={hour.minute}
                  className="wgi-dayview-hour"
                  style={place({ "--top": hour.minute })}
                >
                  {hour.label}
                </span>
              ))}
            </div>
            {view.columns.length === 0 ? (
              <div className="wgi-dayview-column" aria-hidden="true" />
            ) : null}
            {view.columns.map((column, lane) => (
              <div
                key={column.providerId}
                role="group"
                aria-label={column.label}
                className="wgi-dayview-column"
                data-lane={lane}
              >
                {column.shades.map((shade) => (
                  <span
                    key={shade.top}
                    className="wgi-dayview-shade"
                    aria-hidden="true"
                    style={place({ "--top": shade.top, "--height": shade.height })}
                  />
                ))}
                {view.cells.map((cell, index) =>
                  cell.lane === lane ? (
                    <DayCellView
                      key={cellKey(cell)}
                      {...props}
                      drag={drag}
                      cell={cell}
                      now={now}
                      active={index === activeIndex}
                      onFocus={() => {
                        setActiveKey(cellKey(cell));
                      }}
                    />
                  ) : null,
                )}
                {target?.lane === lane && drag.lifted !== null ? (
                  <DropMark target={target} />
                ) : null}
              </div>
            ))}
            {nowTop === null || now === null ? null : (
              <span
                className="wgi-dayview-now"
                aria-hidden="true"
                style={place({ "--top": nowTop })}
              >
                <span className="wgi-dayview-now-time">
                  {practiceTime(new Date(now).toISOString()).replace(/\s?[AP]M$/u, "")}
                </span>
              </span>
            )}
          </div>
        </div>
      </div>
      {view.columns.length === 0 ? (
        <div className="wgi-dayview-overlay">{props.overlay}</div>
      ) : null}
      {props.foot}
      <LiftedCard drag={drag} />
    </div>
  );
}

function ColumnHead({ column }: Readonly<{ column: DayColumn }>) {
  return (
    <div className="wgi-dayview-head" aria-hidden="true">
      <p className="wgi-dayview-name">{column.name}</p>
      <p className="wgi-dayview-place">
        {column.place}
        {column.count === null ? null : (
          <>
            {column.place === "" ? null : <span className="wgi-dayview-dot"> · </span>}
            {column.count.value === null ? (
              <b>{column.count.word}</b>
            ) : (
              <>
                <b>{column.count.value}</b> {column.count.word}
              </>
            )}
          </>
        )}
      </p>
    </div>
  );
}

interface CellViewProps extends DayGridProps {
  readonly drag: DayDrag;
  readonly cell: DayCell;
  readonly now: number | null;
  readonly active: boolean;
  readonly onFocus: () => void;
}

function DayCellView({
  baseId,
  card,
  onCheckIn,
  checking,
  drag,
  cell,
  now,
  active,
  onFocus,
}: CellViewProps) {
  const recordOpen = useOpenRecordVisits();
  const shared = {
    id: `${baseId}-${cellKey(cell)}`,
    controller: card,
    tabIndex: active ? 0 : -1,
    "aria-label": cell.label,
    onFocus,
  };
  const position = place({ "--top": cell.top, "--height": cell.height });

  if (cell.kind === "open")
    return <OpenCellView trigger={shared} cell={cell} position={position} />;

  const offer = canCheckIn(cell, now);
  const { lifted, target } = drag;
  const verdict = target?.verdict;
  /* The ghost the lifted card left, refusing when the card is over a time it cannot take. */
  const ghost =
    lifted?.cell.id === cell.id ? (verdict?.kind === "refused" ? "refused" : "") : undefined;
  const conflict = verdict?.kind === "refused" && verdict.conflictId === cell.id;
  return (
    <div
      className="wgi-dayview-block"
      data-tour={offer ? "day-check-in" : "day-block"}
      data-tone={cell.tone}
      data-record-open={recordOpen.has(cell.id) || undefined}
      data-lifted={ghost}
      data-conflict={conflict || undefined}
      style={position}
    >
      <PopoverTrigger
        {...shared}
        onPointerDown={(event) => {
          drag.onPointerDown(event, cell);
        }}
        payload={{ kind: "appointment", cell }}
        className="wgi-dayview-block-open"
        data-appointment={cell.id}
      >
        <span className="wgi-dayview-block-name" data-ui-redact="patient-name">
          {cell.name}
        </span>
        <span className="wgi-dayview-block-line">
          <TypeIcon icon={cell.icon} className="wgi-dayview-block-icon" />
          <span className="truncate">{cell.line}</span>
        </span>
        {cell.tag === null ? null : <span className="wgi-dayview-block-tag">{cell.tag}</span>}
      </PopoverTrigger>
      {offer ? (
        <PlainButton
          className="wgi-dayview-checkin"
          tabIndex={active ? 0 : -1}
          disabled={checking === cell.id}
          aria-label={`Check in ${cell.name}`}
          onFocus={onFocus}
          onClick={() => {
            onCheckIn(cell);
          }}
        >
          <Check width={14} height={14} aria-hidden="true" />
          {checking === cell.id ? "Checking in…" : "Check in"}
        </PlainButton>
      ) : null}
    </div>
  );
}

/** What every cell's trigger carries, whichever card it opens. */
interface CellTrigger {
  readonly id: string;
  readonly controller: PopoverController<WeekCardPayload>;
  readonly tabIndex: number;
  readonly "aria-label": string;
  readonly onFocus: () => void;
}

/** An open time: a tile that opens the booking card on its start. A quarter hour is too short
    for the dashed edge, so it is marked short (schedule-day.css). */
function OpenCellView({
  trigger,
  cell,
  position,
}: Readonly<{ trigger: CellTrigger; cell: DayOpenCell; position: CssVars }>) {
  return (
    <PopoverTrigger
      {...trigger}
      payload={{ kind: "open", cell }}
      className="wgi-dayview-open"
      data-short={cell.height <= QUARTER_HOUR || undefined}
      style={position}
    >
      <span className="wgi-dayview-open-disc" aria-hidden="true" />
      <span className="wgi-dayview-open-word">
        <span className="wgi-dayview-open-lead">Open · </span>
        {cell.time}
      </span>
      <span className="wgi-dayview-open-book">Book {cell.time}</span>
      <span className="wgi-dayview-open-length">{cell.length}</span>
    </PopoverTrigger>
  );
}
