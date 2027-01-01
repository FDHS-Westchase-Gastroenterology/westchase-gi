"use client";

import { toast } from "@ui-sdk/react/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useId, useState } from "react";

import { Plus, Users } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { createPopoverController } from "@/design/ui/controllers";
import type { PopoverController } from "@/design/ui/controllers";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/design/ui/empty";
import { Kbd, KbdGroup } from "@/design/ui/kbd";
import { PopoverTrigger } from "@/design/ui/popover";
import { weekAppointmentCommand } from "@/domains/scheduling/actions";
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

export function ScheduleDayView({ view, admin }: Readonly<{ view: ScheduleDay; admin: boolean }>) {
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
  /* The Hours sheet's "Reschedule James" opens his card on its Reschedule face. */
  const [opening, setOpening] = useState<string | null>(null);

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
  function moveTo(cell: Readonly<DayAppointmentCell>, target: Readonly<DropTarget>) {
    const { locationId } = target;
    if (locationId === null) return;
    setMove({ view, id: cell.id, target });
    startTransition(async () => {
      try {
        const moved = await send(
          {
            kind: "reschedule",
            id: cell.id,
            expectedVersion: cell.version,
            providerId: target.providerId,
            locationId,
            start: { date: target.date, time: target.time },
            requestVersion: cell.requestVersion,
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
    <section className="wgi-schedule wgi-dayview" aria-labelledby={titleId} {...pendingSection}>
      <header className="wgi-schedule-head">
        <div className="wgi-schedule-nav">
          <h1 id={titleId} className="wgi-schedule-title">
            {view.title}
          </h1>
          <ScheduleDateNav targets={view.targets} unit="day" />
        </div>
        <ScheduleTools value="day" targets={view.targets}>
          {admin && view.date >= view.today ? (
            <HoursButton
              date={view.date}
              onReschedule={(id) => {
                const cell = view.cells.find(
                  (each) => each.kind === "appointment" && each.id === id,
                );
                const block = document.getElementById(`${baseId}-${id}`);
                if (cell?.kind !== "appointment" || block === null) return;
                setOpening(id);
                // The visit may sit below the fold; bring it into view so the card opens beside it.
                block.scrollIntoView({ block: "nearest" });
                void card.open({ payload: { kind: "appointment", cell }, anchor: block });
              }}
            />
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
            <p className="text-wgi-muted">Nobody is scheduled this day.</p>
          )
        }
        foot={
          nobody ? null : <DayFoot hints={hints} offLine={view.offLine} shortcuts={shortcuts} />
        }
      />
      <ShortcutsList controller={shortcuts} anchor=".wgi-dayview-hint-button" side="top" />
      <WeekCardPopover
        card={card}
        rescheduling={opening}
        onClosed={() => {
          setOpening(null);
        }}
      />
    </section>
  );
}

const DAY_HINTS = [
  { keys: ["↑", "↓"], sr: "Up and down arrows:", text: "Move through the day" },
  { keys: ["←", "→"], sr: "Left and right arrows:", text: "Change provider" },
  { keys: ["Return"], sr: null, text: "Open" },
] as const;

function DayFoot({
  hints,
  offLine,
  shortcuts,
}: Readonly<{ hints: boolean; offLine: string | null; shortcuts: PopoverController }>) {
  if (!hints && offLine === null) return null;
  return (
    <div className="absolute right-[23px] bottom-0 left-[calc(23px+var(--dayview-gutter))] flex h-[29px] items-center gap-4 text-[0.75rem] leading-[16px] text-wgi-muted">
      {hints ? (
        <p className="flex flex-none items-center gap-4 whitespace-nowrap">
          {DAY_HINTS.map((hint) => (
            <span key={hint.text} className="inline-flex items-center gap-1.5">
              {hint.keys.length > 1 ? (
                <KbdGroup aria-hidden="true">
                  {hint.keys.map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                </KbdGroup>
              ) : (
                <Kbd>{hint.keys[0]}</Kbd>
              )}
              {hint.sr === null ? null : <span className="sr-only">{hint.sr}</span>} {hint.text}
            </span>
          ))}
          <PopoverTrigger
            controller={shortcuts}
            className="wgi-dayview-hint-button inline-flex items-center gap-1.5"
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

function DayEmpty({ admin }: Readonly<{ admin: boolean }>) {
  return (
    <Empty className="wgi-dayview-empty" data-tour="day-empty">
      <EmptyHeader className="max-w-none gap-0 text-wrap">
        <EmptyMedia
          className="m-0 grid size-[52px] place-items-center rounded-full bg-teal-50 text-teal-700"
          aria-hidden="true"
        >
          <Users className="size-[22px]" />
        </EmptyMedia>
        <EmptyTitle className="mt-6 mb-0 font-[inherit] text-[1.25rem] leading-[28px] font-bold tracking-normal text-wgi-name">
          No providers yet
        </EmptyTitle>
        <EmptyDescription className="mt-2 mb-0 text-[0.9375rem] leading-[22px] text-wgi-muted">
          {admin
            ? "Add a provider and their weekly hours. Their days appear here, and their open times become bookable."
            : "Days appear here once an admin adds providers and their hours in Settings."}
        </EmptyDescription>
      </EmptyHeader>
      {admin ? (
        <EmptyContent className="max-w-none gap-0 text-wrap">
          <Link
            href="/admin/settings/providers?add=1"
            className={buttonVariants({ className: "wgi-dayview-empty-add" })}
          >
            <Plus width={16} height={16} aria-hidden="true" />
            Add a provider
          </Link>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
