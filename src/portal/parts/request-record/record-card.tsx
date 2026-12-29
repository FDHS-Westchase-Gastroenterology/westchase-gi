"use client";

import { toast } from "@ui-sdk/react/toast";
import { useRouter } from "next/navigation";
import { useId, useReducer, useTransition } from "react";

import { ChevronRight, Phone, PhoneOff, X } from "@/design/icons";
import { PlainButton } from "@/design/ui/button";
import { DayCalendar } from "@/design/ui/calendar-pickers";
import { Label } from "@/design/ui/label";
import { RadioGroup, Radio } from "@/design/ui/radio-group";
import { ToggleGroup, Toggle } from "@/design/ui/toggle-group";
import { commandRequest } from "@/domains/requests/actions";
import type { RequestCommand } from "@/domains/requests/contract/command";
import { prefersText } from "@/domains/requests/contract/home-line";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { practiceLocalDay } from "@/platform/time/week-calendar";
import { BookButton, RecordBookingMain } from "@/portal/parts/booking/record-booking";
import { useRecordBooking } from "@/portal/parts/booking/use-record-booking";
import { LineStatusBadge } from "@/portal/parts/request-filters/badge";
import { confirmSave } from "@/portal/parts/shell/feedback/confirm-save";

import {
  ANSWER_LABELS,
  CARD_ANSWERS,
  cardNoteFor,
  cardReadoutFor,
  cardReducer,
  commandFor,
  dayHorizon,
  failureFor,
  FOLLOW_UP_LABELS,
  FOLLOW_UPS,
  INITIAL_DRAFT,
  isContact,
  needsDay,
  savedMessage,
} from "./record-card-model";
import type { CardAnswer, CardDraft, CardEvent } from "./record-card-model";

import "./request-record.css";
import "@/portal/parts/booking/booking.css";

/* The record card (Figma section 03): outcome radios beside the day/booking calendar, strip, and commit footer. */

function useRecordCommit(line: Readonly<HomeLine>, onSaved: () => void) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function save(command: RequestCommand) {
    if (pending) return;
    const toastId = `home-save:${crypto.randomUUID()}`;
    const attempt = confirmSave(
      async (idempotencyKey) =>
        commandRequest({
          requestId: line.id,
          expectedVersion: line.version,
          command,
          idempotencyKey,
        }),
      toastId,
    );
    const landed = attempt.then((result) => {
      if (result.ok) return result;
      throw new Error(failureFor(result.code).message);
    });
    toast.promise(
      landed,
      {
        loading: "Saving…",
        success: (result) => savedMessage(command, line.name, result.callAgainAt),
        error: (cause: unknown) =>
          cause instanceof Error ? cause.message : failureFor("unavailable").message,
      },
      { id: toastId },
    );

    startTransition(async () => {
      const result = await attempt;
      if (!result.ok) {
        if (failureFor(result.code).refresh) router.refresh();
        return;
      }
      onSaved();
      router.refresh();
    });
  }

  return { pending, save };
}

function DayMain({
  draft,
  today,
  locked,
  dispatch,
}: Readonly<{
  draft: Readonly<CardDraft>;
  today: string;
  locked: boolean;
  dispatch: (event: Readonly<CardEvent>) => void;
}>) {
  const idle = !needsDay(draft);
  const readout = cardReadoutFor(draft, today);
  return (
    <div className="wgi-record-main" data-tour="home-card-booking">
      <div className="wgi-record-cal" data-idle={idle || undefined}>
        <DayCalendar
          className="wgi-editor-cal"
          day={idle ? "" : draft.day}
          today={today}
          max={practiceLocalDay(dayHorizon(draft.answer))}
          disabled={locked || idle}
          onChange={(day) => {
            dispatch({ type: "day", day });
          }}
        />
      </div>
      <div className="wgi-record-strip">
        {isContact(draft.answer) ? (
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
        ) : (
          <span />
        )}
        <p className="wgi-record-readout" aria-live="polite">
          {readout === null ? null : (
            <>
              <span className="wgi-record-readout-label">{readout.label}</span>
              <span
                className="wgi-record-readout-value"
                data-missing={readout.missing || undefined}
              >
                {readout.value}
              </span>
            </>
          )}
        </p>
      </div>
    </div>
  );
}

function RecordFoot({
  mode,
  fullOpen,
  locked,
  pending,
  canSave,
  plan,
  onOpenFull,
  onSave,
}: Readonly<{
  mode: "note" | "book" | "save";
  fullOpen: boolean;
  locked: boolean;
  pending: boolean;
  canSave: boolean;
  plan: ReturnType<typeof useRecordBooking>;
  onOpenFull?: (instant: boolean) => void;
  onSave: () => void;
}>) {
  return (
    <div className="wgi-record-foot">
      {onOpenFull === undefined ? null : (
        <PlainButton
          className="wgi-record-full"
          aria-expanded={fullOpen}
          aria-controls={fullOpen ? "wgi-full-record" : undefined}
          onClick={(event) => {
            onOpenFull(event.detail === 0);
          }}
        >
          {fullOpen ? "Hide full record" : "Open full record"}
          <ChevronRight width={14} height={14} />
        </PlainButton>
      )}
      {mode === "book" ? <BookButton booking={plan} locked={locked} /> : null}
      {mode === "save" ? (
        <PlainButton
          className="wgi-record-save"
          data-tour="home-card-booking"
          disabled={locked || !canSave}
          onClick={onSave}
        >
          {pending ? "Saving…" : "Save"}
        </PlainButton>
      ) : null}
    </div>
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
  fullOpen?: boolean;
  answer?: CardAnswer | null;
  onClose: () => void;
  onOpenFull?: (instant: boolean) => void;
  onSettled: (id: string) => void;
}>) {
  const today = practiceLocalDay(0);
  const [draft, dispatch] = useReducer(cardReducer, firstAnswer, (answer) =>
    answer === null ? INITIAL_DRAFT : cardReducer(INITIAL_DRAFT, { type: "answer", answer, today }),
  );
  const commit = useRecordCommit(line, () => {
    onSettled(line.id);
    onClose();
  });
  const answer = draft.answer;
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
          <p className="wgi-record-queue">
            <LineStatusBadge status={line.status} className="wgi-record-badge" />
            <span data-overdue={line.stamp === null ? undefined : true}>{line.timing}</span>
          </p>
          <p className="wgi-record-pref">{prefersText(line.pref)}</p>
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
            <RadioGroup
              aria-labelledby={outcomeId}
              className="wgi-record-answers"
              value={answer}
              disabled={locked}
              onValueChange={(picked) => {
                if (picked !== null) dispatch({ type: "answer", answer: picked, today });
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
        <DayMain draft={draft} today={today} locked={locked} dispatch={dispatch} />
      ) : null}

      <RecordFoot
        mode={mode}
        fullOpen={fullOpen}
        locked={locked}
        pending={commit.pending}
        canSave={command !== null}
        plan={plan}
        onOpenFull={onOpenFull}
        onSave={() => {
          if (command !== null) commit.save(command);
        }}
      />
    </>
  );
}
