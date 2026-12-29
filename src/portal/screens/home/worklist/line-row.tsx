"use client";

import { useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";

import { ChevronRight, Phone } from "@/design/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/design/ui/popover";
import { TableCell, TableRow } from "@/design/ui/table";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import type { LandedPhase } from "@/portal/parts/add-request/landed-request";
import { LineStatusBadge } from "@/portal/parts/request-filters/badge";
import { RecordCard } from "@/portal/parts/request-record/record-card";
import { cardStaysOpen, escapeIsForSheet } from "@/portal/parts/request-record/sheet-coexistence";
import { useTourStep } from "@/portal/parts/shell/onboarding/tour-runner";

import "@/portal/screens/home/home.css";
import "@/portal/parts/request-record/request-record.css";

/* One request line and the record card it opens. The whole row is the
   target — its phone number stays a dial on touch and copyable text on a
   desk, its chevron is the keyboard's way in — and the card anchors to
   the row while the trigger is only the chevron. The row picks the side
   the card opens on, the roomier of above and below, ties below. */

function stop(event: Readonly<{ stopPropagation: () => void }>): void {
  event.stopPropagation();
}

/** True when the click landed on a control of its own — a link or a button —
    or in the card, which renders inside its row. */
function onControl(event: ReactMouseEvent<HTMLTableRowElement>): boolean {
  return event.target instanceof Element && event.target.closest("a, button, [popover]") !== null;
}

/** True when the click ends a text selection inside the row: staff copying
   a phone number, not opening the record. */
function selecting(row: HTMLTableRowElement): boolean {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed && selection.containsNode(row, true);
}

/** The side with more room below or above the row, ties going below. */
function preferredSide(row: HTMLTableRowElement | null): "top" | "bottom" {
  if (row === null) return "bottom";
  const rect = row.getBoundingClientRect();
  return window.innerHeight - rect.bottom >= rect.top ? "bottom" : "top";
}

export function LineRow({
  line,
  dial,
  open,
  fullOpen,
  selected,
  settled,
  landed,
  onOpenChange,
  onOpenFull,
  onSettled,
  tour,
}: Readonly<{
  line: Readonly<HomeLine>;
  /** Render the phone as a dial link (touch) or as copyable text (desktop). */
  dial: boolean;
  open: boolean;
  /** This row's full-record sheet is open beside the card. */
  fullOpen: boolean;
  selected: boolean;
  settled: boolean;
  /** Just added from Home (landed-request.ts): washed amber while its toast shows. */
  landed: LandedPhase | null;
  onOpenChange: (open: boolean) => void;
  onOpenFull: (instant: boolean) => void;
  onSettled: (id: string) => void;
  /** The row the first-sign-in tour points at (tours.ts), if it is this one. */
  tour?: "home-new-row" | "home-top-row";
}>) {
  const rowRef = useRef<HTMLTableRowElement>(null);
  const tourStep = useTourStep();
  /* The tour's tips about the card are about this row's card. */
  const touring = tour === undefined ? null : tourStep;
  const [side, setSide] = useState<"top" | "bottom">("bottom");
  /* Staff work at a desk with a phone in hand: the number is text to read
    and copy (one click selects all of it), not a link that would open a
    softphone. On a touch screen it is a dial. The record card keeps its own
    call link either way. */
  const phone = dial ? (
    <a
      href={line.tel}
      className="appt-phone"
      aria-label={`Call ${line.name} at ${line.phoneDisplay}`}
      data-ui-redact="patient-contact"
      onClick={stop}
      onMouseDown={stop}
      onPointerDown={stop}
    >
      <Phone width={18} height={18} />
      {line.phoneDisplay}
    </a>
  ) : (
    <span className="appt-phone" data-ui-redact="patient-contact">
      <Phone width={18} height={18} />
      {line.phoneDisplay}
    </span>
  );
  return (
    <TableRow
      ref={rowRef}
      data-row={line.id}
      data-tour={tour}
      data-selected={selected || undefined}
      data-open={open || undefined}
      data-settled={settled || undefined}
      data-landed={landed ?? undefined}
      className="wgi-list-row"
      onClick={(event) => {
        /* The whole row opens the record; its phone link stays a dial, its
           chevron is the trigger itself, and a click that selected text
           (the phone number, to copy) is a selection, not an open. */
        if (onControl(event) || selecting(event.currentTarget)) return;
        if (!open) setSide(preferredSide(rowRef.current));
        onOpenChange(!open);
      }}
    >
      <TableCell data-cell="patient">
        <span className="appt-name" data-ui-redact="patient-name">
          {line.name}
        </span>
        <span className="appt-phone-stack">{phone}</span>
      </TableCell>
      <TableCell data-cell="phone">{phone}</TableCell>
      <TableCell data-cell="status">
        <span className="appt-status">
          <span data-col="status">
            <LineStatusBadge status={line.status} />
          </span>
        </span>
      </TableCell>
      <TableCell data-cell="pref">
        <span data-col="pref">{line.pref}</span>
      </TableCell>
      <TableCell data-cell="received">
        {/* An overdue line carries no second badge: its age turns the attention
            ink and bold (D4, 2026-09-13), and the word stays for a screen reader. */}
        <span
          data-col="received"
          data-overdue={line.stamp === null ? undefined : true}
          title={`Received ${line.receivedFull}`}
        >
          {line.receivedRel}
          {line.stamp === null ? null : <span className="sr-only">, {line.stamp}</span>}
        </span>
      </TableCell>
      <TableCell data-cell="open">
        {/* The card renders beside its trigger, so it lives in the row's last
            cell, where a panel is valid markup; it anchors to the whole row. */}
        <Popover
          open={open}
          onOpenChange={(next, details) => {
            /* The card declines a close that belongs to a surface it shares
               the screen with — its own row, the save toast, or the
               full-record sheet beside it. Escape is the card's only while
               the card holds focus; otherwise a mounted sheet takes it
               (sheet-coexistence.ts). */
            if (!next && cardStaysOpen(details, rowRef.current)) {
              details.cancel();
              if (fullOpen && escapeIsForSheet(details)) onOpenFull(true);
              return;
            }
            /* The chevron is a way to open the card too: the side is chosen
               at open time, whichever control asked. */
            if (next) setSide(preferredSide(rowRef.current));
            onOpenChange(next);
          }}
        >
          <PopoverTrigger
            className="appt-line-trigger"
            aria-label={`Open request for ${line.name}`}
          >
            <ChevronRight width={18} height={18} />
          </PopoverTrigger>
          <PopoverContent
            className="wgi-record-card"
            data-tour="home-card"
            paint="card"
            anchor={`[data-row="${line.id}"]`}
            side={side}
            align="start"
            sideOffset={8}
            collisionPadding={8}
            /* While the tour explains this card, its tip keeps focus. */
            initialFocus={
              touring === "log-the-call" || touring === "book-from-card" ? "none" : "auto"
            }
          >
            <RecordCard
              /* The tour's booking tip is about the month of open days, so
                 the card it points at opens on that month. */
              key={touring === "book-from-card" ? "booking" : "card"}
              answer={touring === "book-from-card" ? "booked" : null}
              line={line}
              fullOpen={fullOpen}
              onClose={() => {
                onOpenChange(false);
              }}
              onOpenFull={onOpenFull}
              onSettled={onSettled}
            />
          </PopoverContent>
        </Popover>
      </TableCell>
    </TableRow>
  );
}
