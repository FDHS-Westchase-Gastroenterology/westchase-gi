"use client";

import { useId, useRef, useState } from "react";
import type { ComponentType, ReactNode, SVGProps } from "react";

import { createFocusPress } from "@/design/follow-focus";
import {
  Archive,
  CalendarCheck,
  CircleAlert,
  MessageSquareText,
  Phone,
  PhoneMissed,
  RotateCcw,
  Undo2,
  Voicemail,
} from "@/design/icons";
import { createPopoverController } from "@/design/ui/controllers";
import type { PopoverController, VirtualAnchor } from "@/design/ui/controllers";
import {
  Popover,
  PopoverArrow,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/design/ui/popover";
import {
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaThumb,
  ScrollAreaViewport,
  ScrollAreaScrollbar,
} from "@/design/ui/scroll-area";
import { useWarmDelay } from "@/design/warm-delay";

import type { HistoryDay, HistoryIcon, HistoryRow } from "./record-sections";

import "./request-record.css";
import "@/portal/parts/booking/booking.css";

/* The sheet's history (Figma Ypf9ohpRcGWF5C9T9bSvWW, section 04): a
   line per event (a note, up to two) under sticky practice-local days,
   weighted by what it says, the icons joined by a
   rail, and the sheet's only scroll region while the tab has room for it
   (full-record-sheet-body.tsx decides). A row's full detail is a popover
   beside the sheet, its arrow on the row (HIG Popovers: the arrow points
   at its source, and it never covers the source):

   - A pointer resting on a row opens it after a short delay; once one is
     open, or just closed, the next row opens at once, so reading down the
     list is one gesture. It stays open while the pointer travels from the
     row to the popover.
   - Keyboard focus on a row opens it too, and it follows focus from row
     to row; the row keeps focus (the popover takes none), so the arrow
     keys and Tab stay the list's. Focus leaving the list closes it.
   - A click pins it; an outside press or Escape closes it. The first
     Escape is the popover's, the next the sheet's.

   One popover serves every row through a controller, so there is never more
   than one open (HIG Popovers). */

const ICONS = {
  "no-answer": PhoneMissed,
  voicemail: Voicemail,
  reached: Phone,
  note: MessageSquareText,
  closed: Archive,
  booked: CalendarCheck,
  undo: Undo2,
  reopened: RotateCcw,
  alert: CircleAlert,
  dot: null,
} as const satisfies Record<HistoryIcon, ComponentType<SVGProps<SVGSVGElement>> | null>;

function RowIcon({ icon }: Readonly<{ icon: HistoryIcon }>) {
  const Glyph = ICONS[icon];
  return (
    <span className="wgi-history-icon" aria-hidden="true">
      {Glyph === null ? (
        <i className="size-1.5 rounded-full bg-wgi-icon" />
      ) : (
        <Glyph width={14} height={14} />
      )}
    </span>
  );
}

/** A row's popover payload: the row and the id of the button it opened from. */
interface Opened {
  readonly row: HistoryRow;
  readonly triggerId: string;
}

/* How long a pointer rests on a row before its popover opens. */
const ROW_REST_MS = 400;
/* The popover sits beside the sheet only when the room to the sheet's
   left holds it; narrower, it drops below its row. */
const SIDE_ROOM = 332;

const SHEET = ".wgi-sheet";
/* The popover's anchor: the sheet's left edge at the row's height, so the
   popover stands clear of the sheet with its arrow level with the row, or
   the row itself when the popover drops below it. Read on every
   positioning pass, so it follows the row as the history scrolls. */
function anchorFor(controller: PopoverController<Opened>): VirtualAnchor {
  return {
    getBoundingClientRect: () => {
      const row = document.getElementById(controller.getPayload()?.triggerId ?? "");
      const rect = row?.getBoundingClientRect() ?? new DOMRect();
      const sheet = row?.closest(SHEET)?.getBoundingClientRect();
      return sheet !== undefined && sheet.left >= SIDE_ROOM
        ? new DOMRect(sheet.left, rect.top, 0, rect.height)
        : rect;
    },
  };
}

function RowDetail({ row }: Readonly<{ row: HistoryRow }>) {
  const { detail } = row;
  return (
    <>
      <PopoverArrow />
      <PopoverTitle className="wgi-history-heading">
        <RowIcon icon={row.icon} />
        {detail.heading}
      </PopoverTitle>
      {detail.byline === null ? null : (
        <p className="mt-0 mb-1.5 text-[0.78125rem] leading-[1.125rem] text-wgi-muted">
          {detail.byline}
        </p>
      )}
      {detail.body === null ? null : detail.note ? (
        /* A long note scrolls inside the popover and stops there; the
           history behind it does not move. */
        <div
          className="max-h-55 overflow-y-auto overscroll-contain rounded text-[0.90625rem] leading-[1.45] wrap-anywhere whitespace-pre-wrap text-wgi-name"
          tabIndex={0}
          role="region"
          aria-label="Note text"
          data-ui-redact="staff-note"
        >
          {detail.body}
        </div>
      ) : (
        <p className="text-[0.9375rem] leading-[1.35] font-semibold wrap-anywhere text-wgi-name">
          {detail.body}
        </p>
      )}
      {detail.facts.length === 0 ? null : (
        <dl className="wgi-history-facts">
          {detail.facts.map((fact) => (
            <div key={fact.key}>
              <dt>{fact.key}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

/* The row keeps focus: the popover is read, not worked in, and focus
   staying on the list keeps its keys the list's. */
function HistoryPopup({ anchor, beside }: Readonly<{ anchor: VirtualAnchor; beside: boolean }>) {
  return (
    <PopoverContent<Opened>
      className="box-border w-[18.75rem] max-w-[calc(100vw-1.5rem)] px-4 pt-3.5 pb-4 shadow-[0_1px_1.5px_rgb(15_20_59/8%),0_8px_12px_rgb(15_20_59/14%)]"
      paint="card"
      anchor={anchor}
      side={beside ? "left" : "bottom"}
      sideOffset={12}
      arrowPadding={14}
      initialFocus="none"
    >
      {({ payload }) => (payload === undefined ? null : <RowDetail row={payload.row} />)}
    </PopoverContent>
  );
}

function RowText({ row }: Readonly<{ row: HistoryRow }>) {
  const bold = row.emphasis === "strong" || row.emphasis === "attention";
  const lead: ReactNode = bold ? <b>{row.lead}</b> : row.lead;
  return (
    <span className="wgi-history-text">
      <span
        className="wgi-history-words"
        data-ui-redact={row.icon === "note" ? "staff-note" : undefined}
      >
        {lead}
        {row.rest}
      </span>
      {row.undone ? <span className="wgi-history-undone-note"> · later undone</span> : null}
    </span>
  );
}

export function RecordHistory({
  days,
  rowCount,
}: Readonly<{ days: readonly HistoryDay[]; rowCount: number }>) {
  const baseId = useId();
  const [controller] = useState(() => createPopoverController<Opened>());
  const [focus] = useState(createFocusPress);
  const warm = useWarmDelay(ROW_REST_MS);
  /* Whether the sheet leaves room for the popover beside it, read as one opens. */
  const [beside, setBeside] = useState(true);
  const list = useRef<HTMLElement>(null);
  const labelId = `${baseId}-label`;

  const [anchor] = useState(() => anchorFor(controller));

  return (
    <section ref={list} className="wgi-history" aria-labelledby={labelId}>
      <h3 id={labelId} className="wgi-sheet-label">
        History · {rowCount}
      </h3>
      {rowCount === 0 ? (
        <p className="wgi-sheet-empty">Nothing recorded yet.</p>
      ) : (
        <ScrollArea className="wgi-history-scroll">
          <ScrollAreaViewport
            className="overscroll-y-contain rounded-[6px] px-2"
            role="region"
            aria-labelledby={labelId}
            tabIndex={0}
          >
            <ScrollAreaContent className="wgi-history-days">
              {days.map((day) => (
                <div key={day.key} className="wgi-history-day">
                  <h4 className="wgi-history-date">{day.label}</h4>
                  <ul className="-mx-2 my-0">
                    {day.rows.map((row) => {
                      const id = `${baseId}-${row.id}`;
                      const opened: Opened = { row, triggerId: id };
                      return (
                        <li key={row.id}>
                          <PopoverTrigger
                            controller={controller}
                            payload={opened}
                            id={id}
                            className="wgi-history-row"
                            data-emphasis={row.emphasis}
                            data-note={row.detail.note || undefined}
                            data-undone={row.undone || undefined}
                            onFocus={focus.onFocus}
                          >
                            <RowIcon icon={row.icon} />
                            <RowText row={row} />
                          </PopoverTrigger>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </ScrollAreaContent>
          </ScrollAreaViewport>
          <ScrollAreaScrollbar className="wgi-history-bar">
            <ScrollAreaThumb className="w-1 rounded-[2px] bg-(--wgi-thumb)" />
          </ScrollAreaScrollbar>
        </ScrollArea>
      )}
      <Popover
        controller={controller}
        openOnHover
        delay={warm.delay}
        onOpenChange={(open) => {
          warm.onOpenChange(open);
          if (!open) return;
          const sheet = list.current?.closest(SHEET)?.getBoundingClientRect();
          setBeside((sheet?.left ?? 0) >= SIDE_ROOM);
        }}
      >
        <HistoryPopup anchor={anchor} beside={beside} />
      </Popover>
    </section>
  );
}
