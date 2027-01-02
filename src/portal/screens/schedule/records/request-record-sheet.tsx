"use client";

import { useRef, useState } from "react";

import { Calendar, Plus } from "@/design/icons";
import { Button } from "@/design/ui/button";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { RequestSheetHead } from "@/portal/parts/request-record/full-record-sheet";
import {
  LatestNoteBlock,
  MessageQuote,
} from "@/portal/parts/request-record/full-record-sheet-body";
import { RecordCard } from "@/portal/parts/request-record/record-card";
import type { CardAnswer } from "@/portal/parts/request-record/record-card-model";
import { RecordSheetFrame } from "@/portal/parts/request-record/record-sheet-frame";
import { useRecordRead } from "@/portal/parts/request-record/use-record-read";
import type { RecordRead } from "@/portal/parts/request-record/use-record-read";

import { notBookedText } from "./patient-record-model";
import { RecordNoteComposer } from "./record-note-composer";
import { RequestOrigin, RequestUnread, SheetFootCard } from "./request-read";

import "@/portal/parts/request-record/request-record.css";
import "./patient-record.css";

/* The Schedule's record of a person known only by a request (issue #356;
   Figma Ypf9ohpRcGWF5C9T9bSvWW, section 13, P3): the patient record's
   sheet without its tabs, led by "Not booked yet". The header is Home's
   request header: the name and the close, where the request stands, how
   many calls it has taken, the phone chip beside the email. The body says
   the appointment is not booked and where and when they would like it,
   the latest note, and their request — where it came from, its history,
   and their own words.

   Book appointment is the primary action. It opens Home's record card
   beside the sheet already answered "Appointment scheduled", so the
   card's month (#344) is up with the request's office filled in; Log a
   call opens the same card on its outcomes. Booking registers the
   requester as a patient on the server as it lands and moves the request
   to booked, as booking from Home does; cancelling creates nothing. The
   card is a popover over the sheet's foot, on the popover recipe's motion
   (ui/popover.tsx), or at once from the keyboard. The sheet's own motion
   is the frame's. */

export function RequestRecordSheet({
  line,
  instant,
  onOpenChange,
  onClosed,
  onChanged,
  returnFocus,
}: Readonly<{
  /** The request the address names; null closes the sheet. */
  line: Readonly<HomeLine> | null;
  instant: boolean;
  onOpenChange: (open: boolean) => void;
  onClosed: () => void;
  /** The card saved or booked: the line has moved on and is read again. */
  onChanged: (id: string) => void;
  returnFocus: () => HTMLElement | null;
}>) {
  const read = useRecordRead(line);
  const { shown } = read;

  return (
    <RecordSheetFrame
      open={line !== null}
      contentKey={shown?.id ?? null}
      instant={instant}
      onOpenChange={onOpenChange}
      onExited={() => {
        read.release();
        onClosed();
      }}
      finalFocus={returnFocus}
    >
      {shown === null ? null : (
        <>
          <RequestSheetHead line={shown} read={read} pref={false} />
          <div className="wgi-sheet-body">
            <section className="wgi-sheet-section" aria-labelledby="wgi-sheet-visits-label">
              <h3 id="wgi-sheet-visits-label" className="wgi-sheet-label">
                Appointments
              </h3>
              <p className="flex items-center gap-2.5 rounded-lg border border-dashed border-line-2 px-3.5 py-3 text-[0.875rem] leading-5 text-wgi-muted">
                <Calendar className="size-4 flex-none text-wgi-icon" aria-hidden="true" />
                {notBookedText(shown.pref)}
              </p>
            </section>
            <RequestRecordBody read={read} />
          </div>
          <RequestRecordFoot
            key={shown.id}
            line={shown}
            onChanged={onChanged}
            onNoted={read.refresh}
          />
        </>
      )}
    </RecordSheetFrame>
  );
}

/* What the read produced: a skeleton while it is in flight, a state when
   the request is gone or could not be read, otherwise the latest note and
   their request. */
function RequestRecordBody({ read }: Readonly<{ read: RecordRead }>) {
  if (read.loaded === null) return <RequestUnread read={read} />;
  const { record, sections } = read.loaded;
  const message = record.message?.trim() ?? "";
  return (
    <>
      {sections.latestNote === null ? null : <LatestNoteBlock note={sections.latestNote} />}
      <RequestOrigin title="Their request" record={record} rowCount={sections.rowCount}>
        {message === "" ? null : <MessageQuote message={message} />}
      </RequestOrigin>
    </>
  );
}

type CardOpening = Readonly<{
  answer: CardAnswer | null;
  /** Opened from the keyboard: the card appears at once. */
  keyed: boolean;
  /** The button that opened it, where focus goes back on close. */
  from: HTMLElement;
}>;

/* The foot: Book appointment, then Add a note and Log a call. Book and
   Log a call open the record card over the foot, beside the sheet. */
function RequestRecordFoot({
  line,
  onChanged,
  onNoted,
}: Readonly<{ line: Readonly<HomeLine>; onChanged: (id: string) => void; onNoted: () => void }>) {
  const foot = useRef<HTMLElement>(null);
  const [card, setCard] = useState<CardOpening | null>(null);
  const open = (answer: CardAnswer | null, button: HTMLElement, keyed: boolean) => {
    setCard({ answer, keyed, from: button });
  };

  return (
    <footer
      ref={foot}
      className="wgi-sheet-foot flex flex-none flex-wrap gap-2 border-t border-wgi-rule px-6 py-4 empty:hidden"
    >
      <Button
        type="button"
        className="wgi-sheet-foot-command"
        onClick={(event) => {
          open("booked", event.currentTarget, event.detail === 0);
        }}
      >
        <Plus data-icon="inline-start" aria-hidden="true" />
        Book appointment
      </Button>
      <RecordNoteComposer requestId={line.id} onAdded={onNoted} />
      <Button
        type="button"
        variant="outline"
        className="wgi-sheet-foot-command"
        onClick={(event) => {
          open(null, event.currentTarget, event.detail === 0);
        }}
      >
        Log a call
      </Button>
      <SheetFootCard
        value={card}
        footRef={foot}
        returnFocus={(shown) => shown.from}
        onClose={() => {
          setCard(null);
        }}
      >
        {(shown) => (
          <RecordCard
            key={`${shown.answer ?? "call"}:${line.version}`}
            line={line}
            answer={shown.answer}
            onClose={() => {
              shown.from.focus({ preventScroll: true });
              setCard(null);
            }}
            onSettled={onChanged}
          />
        )}
      </SheetFootCard>
    </footer>
  );
}
