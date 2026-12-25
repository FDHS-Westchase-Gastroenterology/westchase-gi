"use client";

import { Loader2Icon } from "lucide-react";
import { useId } from "react";

import { ChevronRight } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { Field, FieldLabel } from "@/design/ui/field";
import { NativeSelect } from "@/design/ui/native-select";

import { BookingCalendar } from "./booking-calendar";
import { squeezeOptions } from "./card-booking-model";
import type { StripAction } from "./card-booking-model";
import { TimePicker } from "./time-picker";
import type { RecordBooking } from "./use-record-booking";

import "./booking.css";

/* The record card's main column and commit while it books a linked patient
   (issue #344; Figma 09d–09f): the booking month with its open-time discs,
   the strip that says what Book sends, and Book itself. */

const ACTION_LABELS = {
  "retry-read": "Try again",
  "next-month": "Next month",
  "retry-book": "Try again",
  reload: "Reload",
} satisfies Record<StripAction, string>;

function BookingSelect({
  label,
  value,
  placeholder,
  disabled,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: string;
  placeholder: string;
  disabled: boolean;
  options: readonly { readonly value: string; readonly label: string }[];
  onChange: (value: string) => void;
}>) {
  return (
    <span className="wgi-booking-pick">
      <NativeSelect
        aria-label={label}
        className="wgi-booking-select"
        value={value}
        disabled={disabled || options.length === 0}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        {value === "" ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
      <ChevronRight width={14} height={14} />
    </span>
  );
}

function BookingStrip({ booking, locked }: Readonly<{ booking: RecordBooking; locked: boolean }>) {
  const timeId = useId();
  const { draft, month, strip: line, pick, onStripAction } = booking;
  const roster = month.availability ?? month.roster;
  const options = roster === null ? [] : squeezeOptions(roster);
  const picked = draft.providerId === "" ? "" : `${draft.providerId}:${draft.locationId}`;

  return (
    <div className="wgi-record-strip" data-booking="">
      <div className="wgi-booking-row">
        <BookingSelect
          label="Visit type"
          value={month.typeId ?? ""}
          placeholder="Visit type"
          disabled={locked}
          options={month.types.map((type) => ({ value: type.id, label: type.name }))}
          onChange={(typeId) => {
            pick({ type: "typeId", typeId });
          }}
        />
        <div className="wgi-booking-status" aria-live="polite">
          <p className="wgi-record-readout">
            <span className="wgi-record-readout-label">{line.label}</span>
            <span
              className="wgi-record-readout-value"
              data-missing={line.tone === "muted" || undefined}
              data-failed={line.tone === "failed" || undefined}
            >
              {line.value}
            </span>
            {line.detail === null ? null : (
              <span className="wgi-booking-detail" title={line.detail}>
                {line.detail}
              </span>
            )}
          </p>
          {line.action === null ? null : (
            <Button
              variant="ghost"
              size="sm"
              motion="none"
              className="wgi-booking-action"
              disabled={locked}
              onClick={() => {
                if (line.action !== null) onStripAction(line.action);
              }}
            >
              {ACTION_LABELS[line.action]}
            </Button>
          )}
        </div>
      </div>
      {draft.squeeze ? (
        <div className="wgi-booking-squeeze">
          <BookingSelect
            label="Provider"
            value={picked}
            placeholder="Provider"
            disabled={locked}
            options={options}
            onChange={(value) => {
              const option = options.find((entry) => entry.value === value);
              if (option !== undefined)
                pick({
                  type: "squeezeProvider",
                  providerId: option.providerId,
                  locationId: option.locationId,
                });
            }}
          />
          <Field orientation="horizontal" className="wgi-record-when">
            <FieldLabel htmlFor={timeId}>Time</FieldLabel>
            <TimePicker
              id={timeId}
              time={draft.time}
              disabled={locked}
              onPick={(time) => {
                pick({ type: "squeezeTime", time });
              }}
            />
          </Field>
        </div>
      ) : null}
    </div>
  );
}

export function RecordBookingMain({
  booking,
  today,
  last,
  locked,
}: Readonly<{
  booking: RecordBooking;
  today: string;
  /** The last bookable day, practice-local. */
  last: string;
  locked: boolean;
}>) {
  const { draft, month, popover, pick } = booking;
  return (
    <div
      className="wgi-record-main"
      data-tour="home-card-booking"
      inert={booking.book.pending || undefined}
    >
      <div className="wgi-record-cal">
        <BookingCalendar
          month={draft.month}
          day={draft.day}
          today={today}
          last={last}
          availability={month.availability}
          status={month.status}
          taken={draft.taken}
          locked={locked}
          popover={popover}
          onMonth={booking.showMonth}
          onDay={(day) => {
            pick({ type: "day", day });
          }}
          actions={{
            onPickOpen: (start) => {
              pick({ type: "open", ...start });
            },
            onSqueeze: (day) => {
              pick({ type: "squeeze", day });
            },
          }}
        />
      </div>
      <BookingStrip booking={booking} locked={locked} />
    </div>
  );
}

export function BookButton({
  booking,
  locked,
}: Readonly<{ booking: RecordBooking; locked: boolean }>) {
  const { book, command } = booking;
  return (
    <button
      type="button"
      className="wgi-record-save"
      data-tour="home-card-booking"
      disabled={locked || command === null}
      onClick={() => {
        if (command !== null) book.book(command);
      }}
    >
      {book.pending ? (
        <>
          <Loader2Icon data-icon="inline-start" className="animate-spin" aria-hidden="true" />
          Booking…
        </>
      ) : (
        "Book"
      )}
    </button>
  );
}
