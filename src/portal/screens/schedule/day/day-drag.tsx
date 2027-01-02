"use client";

import { bindDrag } from "@ui-sdk/core";
import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { createPortal } from "react-dom";

import { CalendarX, CircleAlert } from "@/design/icons";
import type { CssVars } from "@/portal/screens/schedule/navigation/schedule-toolbar";

import { dropTargetAt, liftedLine, readoutFor } from "./day-drag-model";
import type { DropTarget, DropVerdict } from "./day-drag-model";
import type { DayAppointmentCell, ScheduleDay } from "./schedule-day-model";

import "./schedule-day.css";

/* Dragging a visit to another time or provider on the Day view (issue #354): mouse and pen only;
   evaluates drop placement synchronously against the grid's hours, types, and buffers, gliding
   back to its ghost on Escape or a refused drop. */

const DRAG_SLOP = 4;
const RETURN_FALLBACK_MS = 600;

interface Lifted {
  readonly cell: DayAppointmentCell;
  readonly rect: Readonly<{ left: number; top: number; width: number; height: number }>;
  readonly host: HTMLElement;
  readonly lift: number;
}

interface Session {
  readonly cell: DayAppointmentCell;
  readonly startX: number;
  readonly startY: number;
  readonly grabY: number;
  readonly block: HTMLElement;
  target: DropTarget | null;
  dx: number;
  dy: number;
}

export type DayDropHandler = (cell: DayAppointmentCell, target: DropTarget) => void;

export interface DayDrag {
  readonly lifted: Lifted | null;
  readonly target: DropTarget | null;
  readonly cardRef: RefObject<HTMLDivElement | null>;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>, cell: DayAppointmentCell) => void;
}

export function useDayDrag({
  view,
  bodyRef,
  onLift,
  onDrop,
}: Readonly<{
  view: ScheduleDay;
  bodyRef: RefObject<HTMLDivElement | null>;
  onLift: () => void;
  onDrop: DayDropHandler;
}>): DayDrag {
  const [lifted, setLifted] = useState<Lifted | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const session = useRef<Session | null>(null);
  const letGo = useRef<(() => void) | null>(null);
  const lifts = useRef(0);
  const latest = useRef({ view, onLift, onDrop });
  useEffect(() => {
    latest.current = { view, onLift, onDrop };
  });

  useEffect(() => () => letGo.current?.(), []);

  function aim(clientX: number, clientY: number) {
    const live = session.current;
    const body = bodyRef.current;
    if (live === null || body === null) return;
    const { view: day } = latest.current;
    let next: DropTarget | null = null;
    for (const column of body.querySelectorAll<HTMLElement>("[data-lane]")) {
      const box = column.getBoundingClientRect();
      if (
        clientX < box.left ||
        clientX >= box.right ||
        clientY < box.top - 24 ||
        clientY > box.bottom + 24
      ) {
        continue;
      }
      const minute = box.height / (day.end - day.start);
      next = dropTargetAt(
        day,
        live.cell,
        Number(column.dataset.lane),
        (clientY - live.grabY - box.top) / minute,
        Date.now(),
      );
      break;
    }
    const before = live.target;
    if (
      before?.providerId === next?.providerId &&
      before?.locationId === next?.locationId &&
      before?.startsAt === next?.startsAt
    ) {
      return;
    }
    live.target = next;
    setTarget(next);
  }

  function sendHome() {
    const live = session.current;
    const card = cardRef.current;
    if (live === null) return;
    const from = live.block.getBoundingClientRect();
    session.current = null;
    setTarget(null);
    if (card === null) {
      setLifted(null);
      return;
    }
    const origin = card.getBoundingClientRect();
    const lift = lifts.current;
    let done = false;
    const settle = () => {
      if (done) return;
      done = true;
      setLifted((current) => (current?.lift === lift ? null : current));
    };
    card.dataset.returning = "";
    card.addEventListener("transitionend", settle, { once: true });
    window.setTimeout(settle, RETURN_FALLBACK_MS);
    card.style.translate = `${live.dx + from.left - origin.left}px ${live.dy + from.top - origin.top}px`;
  }

  function drop() {
    const live = session.current;
    if (live === null) return;
    const landing = live.target;
    if (landing?.verdict.kind !== "open") {
      sendHome();
      return;
    }
    const { cell } = live;
    session.current = null;
    setTarget(null);
    setLifted(null);
    latest.current.onDrop(cell, landing);
  }

  function onPointerDown(event: ReactPointerEvent<HTMLElement>, cell: DayAppointmentCell) {
    if (!cell.movable || event.button !== 0 || event.pointerType === "touch") return;
    if (session.current !== null) return;
    const handle = event.currentTarget;
    const block = handle.parentElement;
    if (block === null) return;
    const { clientX: startX, clientY: startY } = event;

    letGo.current = bindDrag(handle, event.nativeEvent, {
      threshold: DRAG_SLOP,
      cancelOnEscape: true,
      onStart() {
        const box = block.getBoundingClientRect();
        session.current = {
          cell,
          startX,
          startY,
          grabY: startY - box.top,
          block,
          target: null,
          dx: 0,
          dy: 0,
        };
        latest.current.onLift();
        lifts.current += 1;
        setLifted({
          cell,
          rect: { left: box.left, top: box.top, width: box.width, height: box.height },
          host: handle.ownerDocument.body,
          lift: lifts.current,
        });
      },
      onMove({ x, y }) {
        const live = session.current;
        if (live === null) return;
        live.dx = x - live.startX;
        live.dy = y - live.startY;
        if (cardRef.current !== null) cardRef.current.style.translate = `${live.dx}px ${live.dy}px`;
        aim(x, y);
      },
      onEnd(_event, canceled) {
        letGo.current = null;
        if (canceled) sendHome();
        else drop();
      },
    });
  }

  return { lifted, target, cardRef, onPointerDown };
}

function toneOf(verdict: Readonly<DropVerdict>): "open" | "booked" | "refused" {
  if (verdict.kind !== "refused") return "open";
  return verdict.refusal === "slot_booked" ? "booked" : "refused";
}

/** The card under the pointer: the visit's name, target time, and placement readout. */
export function LiftedCard({ drag }: Readonly<{ drag: DayDrag }>) {
  const { lifted, target, cardRef } = drag;
  if (lifted === null) return null;
  const { rect, cell, host } = lifted;
  const shown = target !== null && target.verdict.kind !== "origin";
  const tone = shown ? toneOf(target.verdict) : null;
  return createPortal(
    <div
      key={lifted.lift}
      ref={cardRef}
      className="wgi-dayview-lifted"
      aria-hidden="true"
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
    >
      <span className="wgi-dayview-block-open">
        <span className="wgi-dayview-block-name" data-ui-redact="patient-name">
          {cell.name}
        </span>
        <span className="wgi-dayview-block-line">
          <span className="truncate">{liftedLine(cell, target)}</span>
        </span>
      </span>
      {shown ? (
        <span className="wgi-dayview-readout" data-verdict={tone}>
          {tone === "booked" ? <CalendarX width={13} height={13} /> : null}
          {tone === "refused" ? <CircleAlert width={13} height={13} /> : null}
          {readoutFor(target, cell.type)}
        </span>
      ) : null}
    </div>,
    host,
  );
}

/** Where the card would land: teal when it can, coral when it cannot. */
export function DropMark({ target }: Readonly<{ target: DropTarget }>) {
  if (target.verdict.kind === "origin") return null;
  const style: CssVars = { "--top": target.top, "--height": target.height };
  return (
    <span
      className="wgi-dayview-target"
      data-verdict={toneOf(target.verdict)}
      aria-hidden="true"
      style={style}
    />
  );
}
