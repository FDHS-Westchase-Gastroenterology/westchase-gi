"use client";

import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useState } from "react";
import type { ReactNode } from "react";

import { Phone, X } from "@/design/icons";
import { sheetArrive, sheetAtOnce, sheetLeave } from "@/design/motion";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle } from "@/design/ui/dialog";
import { isMailbox } from "@/platform/text/mailbox";

import "./request-record.css";

/* The record sheet's frame, shared by Home's full record and the
   Schedule's patient and request records (issue #356): the right sheet,
   undimmed and non-modal, its dismissal, and the keyboard rule that an
   open or close from the keyboard is instant. What a record says sits
   inside it; full-record-sheet.tsx tells the story of the surface. */

export function RecordSheetFrame({
  open,
  contentKey,
  instant,
  onOpenChange,
  onExited,
  finalFocus,
  children,
}: Readonly<{
  open: boolean;
  /** The record on screen, kept while the sheet leaves; null renders nothing. */
  contentKey: string | null;
  /** The open was keyboard-initiated, so the sheet appears without motion. */
  instant: boolean;
  onOpenChange: (open: boolean) => void;
  /** The exit has completed. */
  onExited: () => void;
  /** Where focus goes on close, asked at close time. */
  finalFocus: () => HTMLElement | null;
  children: ReactNode;
}>) {
  const [arrived, setArrived] = useState(false);
  const [leavingByKey, setLeavingByKey] = useState(false);
  /* A close from outside the sheet (the card's toggle, the address) brings
     the sheet no event to read, so the owner says through `instant`
     whether it was the keyboard. */
  const atOnce = (instant && (!arrived || !open)) || leavingByKey;

  function leave(byKey: boolean): void {
    setLeavingByKey(byKey);
    onOpenChange(false);
  }

  /* The sheet sits beside the page, so it hears Escape itself only while it
     holds focus. With focus on the page the key is the sheet's too; beside
     an open card the card's row passes it on (sheet-coexistence.ts). */
  useShortcut(
    open ? "escape" : null,
    () => {
      leave(true);
    },
    { allowInInput: true },
  );

  return (
    <Drawer
      open={open}
      side="end"
      modal={false}
      physics={atOnce ? sheetAtOnce : open ? sheetArrive : sheetLeave}
      onOpenChange={(next, { source }) => {
        if (!next) leave(source === "keyboard");
      }}
      onOpenChangeComplete={(next) => {
        setArrived(next);
        if (!next) {
          setLeavingByKey(false);
          onExited();
        }
      }}
    >
      {contentKey === null ? null : (
        <DrawerContent
          id="wgi-full-record"
          className="wgi-sheet"
          data-instant={atOnce ? "" : undefined}
          /* The record is there to be read and copied: a pointer dragged
             across it selects text rather than moving the sheet. */
          data-drawer-no-drag=""
          /* Focus lands on the sheet itself, which reads its title. */
          initialFocus="content"
          finalFocus={finalFocus}
        >
          {/* Keyed by the record on screen: a retarget remounts the
              content and its settle replays, the cue that the selection
              changed. */}
          <div className="flex h-full min-h-0 flex-col" key={contentKey}>
            {children}
          </div>
        </DrawerContent>
      )}
    </Drawer>
  );
}

/* The header's first line: the name and the close. The sheet is named by
   the title: the patient, and, for a screen reader, what this surface is. */
export function SheetTitleRow({ name }: Readonly<{ name: string }>) {
  return (
    <>
      <DrawerTitle className="wgi-sheet-name">
        <span className="sr-only">Full record: </span>
        <span data-ui-redact="patient-name">{name}</span>
      </DrawerTitle>
      <DrawerClose className="wgi-sheet-close" aria-label="Close full record">
        <X width={16} height={16} />
      </DrawerClose>
    </>
  );
}

/* The phone as the card's call chip, then the email. `email` is undefined
   until it is known: while `loading`, a placeholder holds its place;
   after a read that failed, nothing does. */
export function SheetContactRow({
  tel,
  phoneDisplay,
  email,
  loading = false,
}: Readonly<{
  tel: string | null;
  phoneDisplay: string;
  email: string | null | undefined;
  loading?: boolean;
}>) {
  const mailbox = email?.trim() ?? "";
  const safeMailbox = mailbox !== "" && isMailbox(mailbox) ? mailbox : null;
  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2">
      {tel === null ? (
        <span className="wgi-sheet-empty">No phone on file</span>
      ) : (
        <a href={tel} className="wgi-record-call wgi-sheet-call" data-ui-redact="patient-contact">
          <Phone width={15} height={15} />
          {phoneDisplay}
        </a>
      )}
      {email === undefined ? (
        loading ? (
          <span className="wgi-sheet-placeholder" aria-hidden="true" />
        ) : null
      ) : safeMailbox === null ? (
        <span className="wgi-sheet-empty">No email provided</span>
      ) : (
        <a
          href={`mailto:${safeMailbox}`}
          className="wgi-sheet-email"
          data-ui-redact="patient-contact"
        >
          {safeMailbox}
        </a>
      )}
    </div>
  );
}
