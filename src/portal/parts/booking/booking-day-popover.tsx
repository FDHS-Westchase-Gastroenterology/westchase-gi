"use client";

import { useId, useMemo, useState } from "react";

import { createFocusPress } from "@/design/follow-focus";
import { PlainButton } from "@/design/ui/button";
import { createPopoverController } from "@/design/ui/controllers";
import type { VirtualAnchor } from "@/design/ui/controllers";
import { PopoverArrow, PopoverContent, PopoverTitle } from "@/design/ui/popover";
import { ToggleGroup, Toggle } from "@/design/ui/toggle-group";
import type { MonthAvailabilityDay } from "@/domains/scheduling/contract/read-contracts";
import { clockLabel, fullDate } from "@/platform/time/week-calendar";

import {
  closedReasons,
  dayOf,
  daySubtitle,
  fullyBooked,
  nearestOpen,
  openBlocks,
} from "./card-booking-model";
import type { OpenBlock, OpenStart } from "./card-booking-model";
import type { RecordBooking } from "./use-record-booking";

import "./booking.css";

/* The booking month's day popover (issue #344; Figma 09d, 09e): the open
   starts per provider for one day, why a closed day is closed, a start
   lost to someone else struck beside the nearest one still open, and
   "Enter a time…" for a start the month does not offer. One popover serves
   every day through a controller (booking-calendar.tsx), so there is
   never more than one open; its payload is the day, and what it lists is
   read from the month at render, so a re-read redraws it in place. */

/** A day popover's payload: the practice-local day. */
interface DayPayload {
  readonly date: string;
}

const CARD_SURFACE = ".wgi-record-card";

/* The controller lives with the card, so a start lost to someone else can
   reopen its day's popover from the booking's own outcome. */
export function useDayPopover() {
  const baseId = useId();
  const [controller] = useState(() => createPopoverController<DayPayload>());
  return useMemo(() => {
    const idFor = (date: string) => `${baseId}-day-${date}`;
    /* The card's full width at the day's row, so the popover stands clear
       of the month on either side with its arrow level with the row. */
    const anchor: VirtualAnchor = {
      getBoundingClientRect: () => {
        const day = document.getElementById(idFor(controller.getPayload()?.date ?? ""));
        const row = day?.getBoundingClientRect() ?? new DOMRect();
        const card = day?.closest(CARD_SURFACE)?.getBoundingClientRect();
        return card === undefined ? row : new DOMRect(card.left, row.top, card.width, row.height);
      },
    };
    const focus = createFocusPress();
    return {
      controller,
      anchor,
      idFor,
      focus,
      /** Opens a day's popover at once, as the booking's outcome does. A day
         that is not a trigger on screen (another month, a locked card) has
         no popover to open. */
      openNow: (date: string) => {
        const day = document.getElementById(idFor(date));
        if (day !== null) focus.press(day);
      },
      close: () => {
        controller.close();
      },
    };
  }, [baseId, controller]);
}

export type DayPopover = ReturnType<typeof useDayPopover>;

const DAY_BODY =
  "flex min-h-0 flex-auto flex-col gap-3.5 -m-1 overflow-y-auto overscroll-contain p-1";

/* One provider's open starts at one office, three to a row and one tab
   stop, the arrow keys moving between them; a start lost to someone else
   stays struck in place, passed over, with the nearest one offered. */
function DayBlock({
  block,
  nearest,
  nearestName,
  onPick,
}: Readonly<{
  block: OpenBlock;
  nearest: OpenStart | null;
  nearestName: string;
  onPick: (start: OpenStart) => void;
}>) {
  const lost = block.times.some((time) => time.taken);
  return (
    <section className="flex flex-col gap-[7px]">
      <p className="flex items-baseline gap-1.5 text-[0.8125rem] text-wgi-name">
        <b className="font-semibold">{block.providerName}</b>
        <span className="text-[0.75rem] text-wgi-label">{block.locationName}</span>
      </p>
      <ToggleGroup<string>
        variant="time"
        className="m-0 grid list-none grid-cols-3 gap-2 p-0"
        aria-label={`${block.providerName}, ${block.locationName}`}
        value={[]}
        onValueChange={(picked) => {
          const time = picked.at(0);
          if (time !== undefined)
            onPick({ providerId: block.providerId, locationId: block.locationId, time });
        }}
      >
        {block.times.map((start) => (
          <Toggle
            key={start.time}
            value={start.time}
            className="wgi-day-time"
            data-taken={start.taken || undefined}
            disabled={start.taken}
            aria-label={start.taken ? `${clockLabel(start.time)}, booked a moment ago` : undefined}
          >
            {clockLabel(start.time)}
          </Toggle>
        ))}
      </ToggleGroup>
      {lost ? (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[0.75rem]">
          <p className="text-amber-800">Booked a moment ago.</p>
          {nearest === null ? null : (
            <PlainButton
              className="wgi-day-use"
              onClick={() => {
                onPick(nearest);
              }}
            >
              Use {clockLabel(nearest.time)}
              {nearestName === "" ? null : ` with ${nearestName}`}
            </PlainButton>
          )}
        </div>
      ) : null}
    </section>
  );
}

/* The day's open starts by provider, or, with none, why each provider has
   none. A start lost to someone else offers the nearest one left. */
function DayBody({
  booking,
  read,
  blocks,
}: Readonly<{
  booking: RecordBooking;
  read: MonthAvailabilityDay;
  blocks: readonly OpenBlock[];
}>) {
  if (blocks.length === 0) {
    const reasons = closedReasons(read);
    if (reasons.length === 0) return null;
    return (
      <div className={DAY_BODY}>
        <ul className="flex flex-col gap-2.5">
          {reasons.map((line) => (
            <li key={line.providerId} className="flex items-center gap-1.5">
              <span className="min-w-0 flex-1 text-[0.8125rem] font-semibold text-wgi-name">
                {line.name}
              </span>
              <span className="flex-none text-right text-[0.75rem] whitespace-nowrap text-wgi-label">
                {line.reason}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const { taken } = booking.draft;
  const nearest = taken?.day === read.date ? nearestOpen(read, taken) : null;
  const nearestName =
    nearest === null || nearest.providerId === taken?.providerId
      ? ""
      : (booking.month.availability?.providers.find(
          (provider) => provider.id === nearest.providerId,
        )?.name ?? "");
  const full = fullyBooked(read);
  return (
    <div className={DAY_BODY}>
      {blocks.map((block) => (
        <DayBlock
          key={`${block.providerId}:${block.locationId}`}
          block={block}
          nearest={nearest}
          nearestName={nearestName}
          onPick={(start) => {
            booking.pick({ type: "open", day: read.date, ...start });
            booking.popover.close();
          }}
        />
      ))}
      {full.length === 0 ? null : <p className="wgi-day-full">Fully booked: {full.join(", ")}</p>}
    </div>
  );
}

function DayDetail({ booking, date }: Readonly<{ booking: RecordBooking; date: string }>) {
  const { month, draft } = booking;
  const read = dayOf(month.availability, date);
  const blocks = read === null ? [] : openBlocks(read, draft.taken);
  return (
    <>
      <PopoverArrow className="[--arrow-size:14px]" />
      <div className="flex flex-none flex-col gap-1">
        <PopoverTitle className="m-0 font-[inherit] text-[0.9375rem] leading-normal font-bold text-wgi-name">
          {fullDate(date)}
        </PopoverTitle>
        <p className="text-[0.75rem] text-wgi-muted tabular-nums">
          {daySubtitle(read, blocks.length, month.status)}
        </p>
      </div>
      {read === null ? null : <DayBody booking={booking} read={read} blocks={blocks} />}
      <div className="flex flex-none border-t border-wgi-rule pt-3">
        {/* The provider and time row for this day, for a start the month does not offer. */}
        <PlainButton
          className="wgi-day-enter"
          onClick={() => {
            booking.pick({ type: "squeeze", day: date });
            booking.popover.close();
          }}
        >
          Enter a time…
        </PlainButton>
      </div>
    </>
  );
}

/* The day keeps focus when its popover opens: Tab is the way in. */
export function DayPopup({ booking }: Readonly<{ booking: RecordBooking }>) {
  return (
    <PopoverContent<DayPayload>
      className="wgi-day-popover"
      paint="card"
      anchor={booking.popover.anchor}
      side="right"
      sideOffset={12}
      arrowPadding={14}
      initialFocus="none"
    >
      {({ payload }) =>
        payload === undefined ? null : <DayDetail booking={booking} date={payload.date} />
      }
    </PopoverContent>
  );
}
