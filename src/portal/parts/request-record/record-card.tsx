"use client";

import { useId, useReducer } from "react";
import type { ReactNode } from "react";

import { ChevronRight, Phone, PhoneOff, X } from "@/design/icons";
import { Button, PlainButton } from "@/design/ui/button";
import { DayCalendar } from "@/design/ui/calendar-pickers";
import { Label } from "@/design/ui/label";
import { RadioGroup, Radio } from "@/design/ui/radio-group";
import { ToggleGroup, Toggle } from "@/design/ui/toggle-group";
import { prefersText } from "@/domains/requests/contract/home-line";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { practiceLocalDay } from "@/platform/time/week-calendar";
import { BookButton, RecordBookingMain } from "@/portal/parts/booking/record-booking";
import { useRecordBooking } from "@/portal/parts/booking/use-record-booking";
import { LineStatusBadge } from "@/portal/parts/request-filters/badge";

import {
  ANSWER_LABELS,
  CARD_ANSWERS,
  cardNoteFor,
  cardReadoutFor,
  cardReducer,
  commandFor,
  dayHorizon,
  FOLLOW_UP_LABELS,
  FOLLOW_UPS,
  INITIAL_DRAFT,
  isContact,
  needsDay,
} from "./record-card-model";
import type { CardAnswer, CardDraft, CardEvent, CardReadout } from "./record-card-model";
import { messageLabel } from "./record-sections";
import { useRecordCommit } from "./use-record-commit";
import { useRecordRead } from "./use-record-read";
import type { RecordRead } from "./use-record-read";

import "./request-record.css";
import "@/portal/parts/booking/booking.css";

/* ---- The record card: read, call, record ----
   One surface for the whole call. The column says who is asking and how to
   reach them, then asks what happened. Beside it the card first shows what
   the call is about, the request's own words and the latest staff note,
   read as the card opens, so nobody has to open a second surface to learn
   why the patient wants to be seen. The month takes that place only once
   an answer needs a day: a contact answer's call-back, or a booking, which
   hands the column to the booking calendar (parts/booking/). A strip along
   the lower edge holds the second question and reads back what Save
   records. Nothing is recorded until Save. One footer spans both columns:
   the way into the full record, and Save (Figma Ypf9ohpRcGWF5C9T9bSvWW,
   section 03). The card keeps one height in every state. Under the sidebar
   breakpoint the column stacks above the rest and the card scrolls with
   the footer pinned along its lower edge. The rules live in
   record-card-model.ts, the save in use-record-commit.ts. */

/* The answers: a radio group, one whole-row label per answer,
   the closing row ruled off beneath the others. */
function AnswerRows({
  labelId,
  answer,
  locked,
  onPick,
}: Readonly<{
  labelId: string;
  answer: CardAnswer | null;
  locked: boolean;
  onPick: (answer: CardAnswer) => void;
}>) {
  return (
    <RadioGroup
      aria-labelledby={labelId}
      className="wgi-record-answers"
      value={answer}
      disabled={locked}
      onValueChange={(picked) => {
        if (picked !== null) onPick(picked);
      }}
    >
      {CARD_ANSWERS.map((row) => (
        <Label
          key={row}
          className="wgi-answer leading-snug"
          data-closes={row === "not_actionable" ? "true" : undefined}
        >
          <Radio value={row} />
          {ANSWER_LABELS[row]}
        </Label>
      ))}
    </RadioGroup>
  );
}

/* The second question, at the strip's left. A contact answer: a
   toggle group as a segmented control, Call again or No call,
   the pressed one raised onto the surface. Any other state leaves the
   place empty. */
function StripControl({
  draft,
  locked,
  dispatch,
}: Readonly<{
  draft: Readonly<CardDraft>;
  locked: boolean;
  dispatch: (event: Readonly<CardEvent>) => void;
}>) {
  if (!isContact(draft.answer)) return <span />;
  return (
    <ToggleGroup
      aria-label="Follow-up"
      className="wgi-record-follow"
      size="sm"
      value={[draft.followUp]}
      deselectable={false}
      disabled={locked}
      onValueChange={(value) => {
        const followUp = value.at(0);
        if (followUp !== undefined) dispatch({ type: "followUp", followUp });
      }}
    >
      {FOLLOW_UPS.map((followUp) => (
        <Toggle key={followUp} value={followUp}>
          {followUp === "call" ? (
            <Phone data-icon="inline-start" />
          ) : (
            <PhoneOff data-icon="inline-start" />
          )}
          {FOLLOW_UP_LABELS[followUp]}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

/* The strip's right: a small label over what Save records, or the pick
   it still waits for in the quiet ink — the disabled Save's hint. Polite,
   so a screen reader hears the ask change without losing its place. */
function StripReadout({ readout }: Readonly<{ readout: Readonly<CardReadout> | null }>) {
  return (
    <p className="wgi-record-readout" aria-live="polite">
      {readout === null ? null : (
        <>
          <span className="wgi-record-readout-label">{readout.label}</span>
          <span className="wgi-record-readout-value" data-missing={readout.missing || undefined}>
            {readout.value}
          </span>
        </>
      )}
    </p>
  );
}

/* What the call is about, in the place the month takes once a day is
   needed. The header already carries what the list knows, so a slow or
   failed read never hides the number. */
function RecordContext({ read }: Readonly<{ read: RecordRead }>) {
  const messageId = useId();
  const noteId = useId();
  if (read.loaded === null) {
    if (read.outcome === null) {
      return (
        <div className="wgi-record-context" role="status">
          <span className="sr-only">Loading the request</span>
          <i data-stands-for="label" />
          <i />
          <i />
          <i data-stands-for="short" />
        </div>
      );
    }
    const gone = read.outcome.kind === "gone";
    return (
      <div className="wgi-record-context" role="alert">
        <p className="wgi-record-context-none">
          {gone ? "This request no longer exists." : "The request couldn’t be read."}
        </p>
        {gone ? null : (
          <Button type="button" variant="outline" size="sm" onClick={read.retry}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  const { record, sections } = read.loaded;
  const message = record.message?.trim() ?? "";
  const note = sections.latestNote;
  return (
    <div className="wgi-record-context">
      <section aria-labelledby={messageId}>
        <h3 id={messageId} className="wgi-record-context-label">
          {messageLabel(record)}
        </h3>
        {message === "" ? (
          <p className="wgi-record-context-none">None</p>
        ) : (
          <blockquote className="wgi-record-context-quote" data-ui-redact="patient-message">
            {message}
          </blockquote>
        )}
      </section>
      {note === null ? null : (
        <section aria-labelledby={noteId}>
          <h3 id={noteId} className="wgi-record-context-label">
            Latest note
          </h3>
          <figure className="wgi-record-context-note">
            <p data-ui-redact="staff-note">{note.text}</p>
            <figcaption>{note.byline}</figcaption>
          </figure>
        </section>
      )}
    </div>
  );
}

/* The column beside the answers for everything but a booking. Until an
   answer needs a day it is what the request says; a contact answer that
   means to call again turns it into the month, to pick the day Save
   records. The strip is one height in every state, so the card never jumps. */
function DayMain({
  draft,
  today,
  locked,
  read,
  dispatch,
}: Readonly<{
  draft: Readonly<CardDraft>;
  today: string;
  locked: boolean;
  read: RecordRead;
  dispatch: (event: Readonly<CardEvent>) => void;
}>) {
  const readout = cardReadoutFor(draft, today);
  return (
    <div className="wgi-record-main" data-tour="home-card-booking">
      {needsDay(draft) ? (
        <div className="wgi-record-cal">
          <DayCalendar
            className="wgi-editor-cal"
            day={draft.day}
            today={today}
            max={practiceLocalDay(dayHorizon(draft.answer))}
            disabled={locked}
            onChange={(day) => {
              dispatch({ type: "day", day });
            }}
          />
        </div>
      ) : (
        <RecordContext read={read} />
      )}
      {/* The strip keeps its height while it has nothing to say, and draws no rule then. */}
      <div
        className="wgi-record-strip"
        data-empty={(!isContact(draft.answer) && readout === null) || undefined}
      >
        <StripControl draft={draft} locked={locked} dispatch={dispatch} />
        <StripReadout readout={readout} />
      </div>
    </div>
  );
}

/* One footer spans both columns: the way into the full record, and the
   card's commit — Save, or Book for a linked booking. */
function RecordFoot({
  fullOpen,
  onOpenFull,
  children,
}: Readonly<{
  fullOpen: boolean;
  onOpenFull: ((instant: boolean) => void) | undefined;
  children: ReactNode;
}>) {
  return (
    <div className="wgi-record-foot">
      {onOpenFull === undefined ? null : (
        <PlainButton
          className="wgi-record-full"
          /* The sheet's toggle: the card stays as the sheet's companion,
             so the foot that opened it also hides it. */
          aria-expanded={fullOpen}
          aria-controls={fullOpen ? "wgi-full-record" : undefined}
          onClick={(event) => {
            /* A click with no pointer behind it (Enter or Space) has detail 0. */
            onOpenFull(event.detail === 0);
          }}
        >
          {fullOpen ? "Hide full record" : "Open full record"}
          <ChevronRight width={14} height={14} />
        </PlainButton>
      )}
      {children}
    </div>
  );
}

function SaveButton({
  pending,
  disabled,
  onSave,
}: Readonly<{ pending: boolean; disabled: boolean; onSave: () => void }>) {
  return (
    <PlainButton
      className="wgi-record-save"
      data-tour="home-card-booking"
      disabled={disabled}
      onClick={onSave}
    >
      {pending ? "Saving…" : "Save"}
    </PlainButton>
  );
}

export function RecordCard({
  line,
  fullOpen = false,
  answer: firstAnswer = null,
  onClose,
  onOpenFull,
  onSettled,
}: Readonly<{
  line: Readonly<HomeLine>;
  /** This record's full-record sheet is open beside the card. */
  fullOpen?: boolean;
  /** The answer the card opens on; Book appointment opens it booking. */
  answer?: CardAnswer | null;
  onClose: () => void;
  /** Toggles the full record — opens it, or hides it when it already shows
      this record. `instant` when the press came from the keyboard: the
      sheet then opens or closes without motion. A card opened from the
      full record has no toggle. */
  onOpenFull?: (instant: boolean) => void;
  onSettled: (id: string) => void;
}>) {
  /* Practice-local today, read once per render so the bounds, the horizon
     check and the calendar agree even across midnight. */
  const today = practiceLocalDay(0);
  const [draft, dispatch] = useReducer(cardReducer, firstAnswer, (answer) =>
    answer === null ? INITIAL_DRAFT : cardReducer(INITIAL_DRAFT, { type: "answer", answer, today }),
  );
  const commit = useRecordCommit(line, () => {
    onSettled(line.id);
    onClose();
  });
  /* What the request says, read as the card opens. */
  const read = useRecordRead(line);
  const answer = draft.answer;

  /* Every request books against live openings. When no patient is linked
     yet, the existing booking action registers the requester on Book. */
  const booking = answer === "booked";
  const plan = useRecordBooking(
    {
      name: line.name,
      location: line.location,
      patientId: line.patientId,
      request: { id: line.id, version: line.version },
    },
    {
      active: booking,
      today,
      onBooked: () => {
        onSettled(line.id);
        onClose();
      },
    },
  );

  const note = cardNoteFor(line.status);
  const mode = note !== null ? "note" : booking ? "book" : "save";
  const locked = commit.pending || plan.book.pending;
  const command = commandFor(draft, today);

  const outcomeId = useId();

  return (
    <>
      <div className="wgi-record-side" inert={plan.book.pending || undefined}>
        <div className="wgi-record-head">
          <p className="wgi-record-name" data-ui-redact="patient-name">
            {line.name}
          </p>
          {/* Where the line stands, as the list says it — its badge, scaled
              to the head — then when it is due, in words. */}
          <p className="wgi-record-queue">
            <LineStatusBadge status={line.status} className="wgi-record-badge" />
            <span data-overdue={line.stamp === null ? undefined : true}>{line.timing}</span>
          </p>
          <p className="wgi-record-pref">{prefersText(line.pref)}</p>
          {/* The card's own close, at the head's right like the sheet's: an
              outside press also closes it, but not a press in the sheet
              beside it, and a pointer should not have to guess. */}
          <PlainButton
            className="wgi-record-close"
            aria-label="Close record card"
            onClick={onClose}
          >
            <X width={16} height={16} />
          </PlainButton>
        </div>
        <a href={line.tel} className="wgi-record-call" data-ui-redact="patient-contact">
          <Phone width={15} height={15} />
          {line.phoneDisplay}
        </a>

        {note === null ? (
          <>
            <p id={outcomeId} className="wgi-record-label">
              Outcome
            </p>
            <AnswerRows
              labelId={outcomeId}
              answer={answer}
              locked={locked}
              onPick={(picked) => {
                dispatch({ type: "answer", answer: picked, today });
              }}
            />
          </>
        ) : (
          <p className="wgi-record-note">{note}</p>
        )}
      </div>

      {mode === "book" ? (
        <RecordBookingMain
          booking={plan}
          today={today}
          last={practiceLocalDay(dayHorizon(answer))}
          locked={locked}
        />
      ) : mode === "save" ? (
        <DayMain draft={draft} today={today} locked={locked} read={read} dispatch={dispatch} />
      ) : null}

      <RecordFoot fullOpen={fullOpen} onOpenFull={onOpenFull}>
        {mode === "book" ? <BookButton booking={plan} locked={locked} /> : null}
        {mode === "save" ? (
          <SaveButton
            pending={commit.pending}
            disabled={locked || command === null}
            onSave={() => {
              if (command !== null) commit.save(command);
            }}
          />
        ) : null}
      </RecordFoot>
    </>
  );
}
