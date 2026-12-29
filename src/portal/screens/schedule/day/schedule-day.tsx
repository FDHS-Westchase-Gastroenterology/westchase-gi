"use client";

import { toast } from "@ui-sdk/react/toast";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useEffectEvent, useId, useState } from "react";

import { createPopoverController } from "@/design/ui/controllers";
import type { PopoverController } from "@/design/ui/controllers";
import { Kbd, KbdGroup } from "@/design/ui/kbd";
import { PopoverTrigger } from "@/design/ui/popover";
import { weekAppointmentCommand } from "@/domains/scheduling/actions";
import type { WeekAppointmentOutcome } from "@/domains/scheduling/actions";
import type { WeekAppointmentCommand } from "@/domains/scheduling/contract/appointment-card";
import { practiceTime } from "@/platform/time/week-calendar";
import { confirmSave } from "@/portal/parts/shell/feedback/confirm-save";
import {
  checkedInDetail,
  failureMessage,
  movedFromDetail,
} from "@/portal/screens/schedule/appointments/week-card-model";
import { useUndoLanded } from "@/portal/screens/schedule/appointments/week-card-parts";
import type { Said } from "@/portal/screens/schedule/appointments/week-card-parts";
import { WeekCardPopover } from "@/portal/screens/schedule/appointments/week-cards";
import type { WeekCardPayload } from "@/portal/screens/schedule/appointments/week-cards";
import {
  ScheduleDateNav,
  ScheduleTools,
  ShortcutsList,
  usePendingSection,
  useScheduleShortcuts,
} from "@/portal/screens/schedule/navigation/schedule-toolbar";

import type { DropTarget, PendingMove } from "./day-drag-model";
import { withMove } from "./day-drag-model";
import { DayEmpty } from "./day-empty";
import { DayGrid } from "./day-grid";
import { HoursButton } from "./hours/day-hours-sheet";
import type { DayAppointmentCell, ScheduleDay } from "./schedule-day-model";

import "./schedule-day.css";
import "@/portal/screens/schedule/schedule.css";

/* The Schedule's day view (issue #351; Figma Ypf9ohpRcGWF5C9T9bSvWW, page
   02, S5 and B5–B6): every provider working one date, side by side.

   - A click on a block opens #345's appointment card; a click on open
     time opens its booking card. One popover serves every cell through a
     controller, so only one card is open at a time.
   - A booking, or a Check in from a block, re-reads the day and raises
     the undo toast: what landed, when and where, and Undo while the
     server still allows it.
   - A visit dragged to open time lands there at once and the server is
     told after (day-drag.tsx); if the server refuses, the day is read
     again and the card is back where it was.
   - The day is one focus group (day-grid.tsx); the Schedule's shortcuts
     (schedule-toolbar.tsx) move between days and views, and ? or "All
     shortcuts" lists them. */

export function ScheduleDayView({
  view,
  admin,
  reschedule = null,
}: Readonly<{
  view: ScheduleDay;
  admin: boolean;
  /** A visit the address asks to open ready to move (`&reschedule=`), from Settings. */
  reschedule?: string | null;
}>) {
  const router = useRouter();
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const pendingSection = usePendingSection();
  const [card] = useState(() => createPopoverController<WeekCardPayload>());
  const [checking, setChecking] = useState<string | null>(null);
  const [move, setMove] = useState<PendingMove | null>(null);
  const [hints, setHints] = useState(false);
  const [shortcuts] = useState(() => createPopoverController());

  useScheduleShortcuts(view.targets, () => {
    setHints(true);
    void shortcuts.open();
  });

  const landed = useUndoLanded();

  /* Opens a visit's card on its Reschedule face: the Hours sheet's
     "Reschedule James", and a visit the address names. */
  function openReschedule(id: string) {
    const cell = view.cells.find((each) => each.kind === "appointment" && each.id === id);
    const block = document.getElementById(`${baseId}-${id}`);
    if (cell?.kind !== "appointment" || block === null) return;
    // The visit may sit below the fold; bring it into view so the card opens beside it.
    block.scrollIntoView({ block: "nearest" });
    void card.open({ payload: { kind: "appointment", cell, face: "reschedule" }, anchor: block });
  }

  /* A visit the address names opens once, as the day arrives, and the
     address lets go of it, so a reload or Back does not open it again. */
  const openAsked = useEffectEvent((id: string) => {
    const address = new URL(window.location.href);
    address.searchParams.delete("reschedule");
    window.history.replaceState(null, "", `${address.pathname}${address.search}`);
    openReschedule(id);
  });
  useEffect(() => {
    if (reschedule === null) return undefined;
    /* The card's popover is bound a moment after the day mounts; opened
       sooner it has no anchor to stand beside. */
    const timer = window.setTimeout(() => {
      openAsked(reschedule);
    });
    return () => {
      window.clearTimeout(timer);
    };
  }, [reschedule]);

  /* Sends one change and says how it landed. A refusal says why, and the
     day is read again. */
  async function send(command: WeekAppointmentCommand, said: Said) {
    const outcome = await confirmSave(async (idempotencyKey) =>
      weekAppointmentCommand({ idempotencyKey, command }),
    );
    if (outcome.ok) landed(outcome, said);
    else {
      toast.error(failureMessage(outcome.code));
      router.refresh();
    }
    return outcome.ok;
  }

  function checkIn(cell: Readonly<DayAppointmentCell>) {
    if (checking !== null) return;
    setChecking(cell.id);
    startTransition(async () => {
      try {
        await send(
          { kind: "check_in", id: cell.id, expectedVersion: cell.version },
          {
            headline: `${cell.name} is checked in`,
            detail: () => checkedInDetail(new Date(), cell.startsAt, cell.providerName),
          },
        );
      } finally {
        setChecking(null);
      }
    });
  }

  /* Figma Ap3: an accepted drop lands before the server answers and stays
     there until it is known how it ended (confirm-save.ts), with nothing
     else to drag meanwhile; then the undo toast says where it went and
     where it was. */
  function moveTo(
    cell: Readonly<DayAppointmentCell>,
    target: Readonly<DropTarget>,
    read: Promise<WeekAppointmentOutcome>,
  ) {
    const { locationId } = target;
    if (locationId === null) return;
    setMove({ view, id: cell.id, target });
    startTransition(async () => {
      try {
        const current = await read;
        const moved = await send(
          {
            kind: "reschedule",
            id: cell.id,
            expectedVersion: current.ok ? current.detail.version : cell.version,
            providerId: target.providerId,
            locationId,
            start: { date: target.date, time: target.time },
            requestVersion: current.ok ? current.detail.requestVersion : null,
          },
          {
            headline: `${cell.name} moved to ${practiceTime(target.startsAt)} with ${target.providerName}`,
            detail: movedFromDetail(cell.startsAt, cell.providerName),
          },
        );
        if (!moved) setMove(null);
      } catch {
        setMove(null);
        toast.error("The schedule couldn't be reached. Try again.");
      }
    });
  }

  const shown = withMove(view, move);
  const nobody = view.activeProviderCount === 0;
  return (
    <section
      className="portal-page wgi-schedule wgi-dayview"
      aria-labelledby={titleId}
      {...pendingSection}
    >
      <header className="portal-page-head wgi-schedule-head">
        <div className="portal-page-heading wgi-schedule-nav">
          <h1 id={titleId} className="portal-page-title wgi-schedule-title" tabIndex={-1}>
            {view.title}
          </h1>
          <ScheduleDateNav targets={view.targets} unit="day" />
        </div>
        <ScheduleTools value="day" targets={view.targets}>
          {admin && view.date >= view.today ? (
            <HoursButton date={view.date} onReschedule={openReschedule} />
          ) : null}
        </ScheduleTools>
      </header>
      <DayGrid
        view={shown}
        baseId={baseId}
        card={card}
        onMove={moveTo}
        onArrow={() => {
          setHints(true);
        }}
        onCheckIn={checkIn}
        checking={checking}
        overlay={
          nobody ? (
            <DayEmpty admin={admin} />
          ) : (
            <p className="wgi-dayview-nobody">Nobody is scheduled this day.</p>
          )
        }
        foot={
          nobody ? null : <DayFoot hints={hints} offLine={view.offLine} shortcuts={shortcuts} />
        }
      />
      <ShortcutsList controller={shortcuts} anchor=".wgi-dayview-hint-button" side="top" />
      <WeekCardPopover card={card} />
    </section>
  );
}

/* The row under the day's grid: keyboard hints (once arrows are used) and off-duty providers. */
function DayFoot({
  hints,
  offLine,
  shortcuts,
}: Readonly<{
  hints: boolean;
  offLine: string | null;
  shortcuts: PopoverController;
}>) {
  if (!hints && offLine === null) return null;
  return (
    <div className="wgi-dayview-foot">
      {hints ? (
        <p className="wgi-dayview-hints">
          <span className="wgi-dayview-hint">
            <KbdGroup aria-hidden="true">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
            </KbdGroup>
            <span className="sr-only">Up and down arrows:</span> Move through the day
          </span>
          <span className="wgi-dayview-hint">
            <KbdGroup aria-hidden="true">
              <Kbd>←</Kbd>
              <Kbd>→</Kbd>
            </KbdGroup>
            <span className="sr-only">Left and right arrows:</span> Change provider
          </span>
          <span className="wgi-dayview-hint">
            <Kbd>Return</Kbd> Open
          </span>
          <PopoverTrigger
            controller={shortcuts}
            className="wgi-dayview-hint wgi-dayview-hint-button"
          >
            <KbdGroup aria-hidden="true">
              <Kbd>?</Kbd>
            </KbdGroup>
            All shortcuts
          </PopoverTrigger>
        </p>
      ) : null}
      {offLine === null ? null : (
        <p className="wgi-dayview-off" title={offLine}>
          {offLine}
        </p>
      )}
    </div>
  );
}
