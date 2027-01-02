"use client";

import { Loader2Icon } from "lucide-react";
import { useId, useState } from "react";

import { Clock } from "@/design/icons";
import { Button, PlainButton } from "@/design/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/design/ui/popover";
import { TimeInput } from "@/design/ui/segment-inputs";
import {
  Select,
  SelectContent,
  SelectOptions,
  SelectTrigger,
  SelectValue,
} from "@/design/ui/select";
import type { SelectOption } from "@/design/ui/select";
import { clockLabel, timeWithinDay } from "@/platform/time/week-calendar";

import { BookingCalendar } from "./booking-calendar";
import { squeezeOptions } from "./card-booking-model";
import type { StripAction } from "./card-booking-model";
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
  options: readonly SelectOption[];
  onChange: (value: string) => void;
}>) {
  return (
    <Select
      items={[...options]}
      value={value === "" ? null : value}
      disabled={disabled || options.length === 0}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger aria-label={label} className="wgi-booking-select">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectOptions items={options} />
      </SelectContent>
    </Select>
  );
}

const OPENING_TIME = "09:00";

function TimePicker({
  time,
  disabled,
  onPick,
}: Readonly<{
  time: string;
  disabled: boolean;
  onPick: (time: string) => void;
}>) {
  const baseId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <div className="flex items-center gap-2">
      <span
        id={`${baseId}-label`}
        className="flex-none text-[0.781rem] font-semibold text-wgi-muted"
      >
        Time
      </span>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setDraft(timeWithinDay(time) ? time : OPENING_TIME);
          setOpen(next);
        }}
      >
        <PopoverTrigger
          id={`${baseId}-trigger`}
          className="wgi-time-trigger"
          aria-labelledby={`${baseId}-label ${baseId}-trigger`}
          disabled={disabled}
          data-empty={time === "" || undefined}
        >
          <Clock />
          <span>{timeWithinDay(time) ? clockLabel(time) : "Choose"}</span>
        </PopoverTrigger>
        <PopoverContent paint="card" side="top" align="end" className="p-3">
          <form
            className="grid gap-2.5"
            action={() => {
              if (draft === null) return;
              onPick(draft);
              setOpen(false);
            }}
          >
            <PopoverTitle className="m-0 text-(length:--pt-sm) font-bold text-wgi-name">
              Choose a start time
            </PopoverTitle>
            <TimeInput aria-label="Start time" value={draft} onValueChange={setDraft} />
            <Button type="submit" size="sm" disabled={draft === null}>
              Done
            </Button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function BookingStrip({ booking, locked }: Readonly<{ booking: RecordBooking; locked: boolean }>) {
  const { draft, month, strip: line, pick, onStripAction } = booking;
  const options = month.roster === null ? [] : squeezeOptions(month.roster);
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
        <div className="flex min-w-0 flex-auto items-center justify-end gap-2.5" aria-live="polite">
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
          <TimePicker
            time={draft.time}
            disabled={locked}
            onPick={(time) => {
              pick({ type: "squeezeTime", time });
            }}
          />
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
  return (
    <div
      className="wgi-record-main"
      data-tour="home-card-booking"
      inert={booking.book.pending || undefined}
    >
      <div className="wgi-record-cal">
        <BookingCalendar booking={booking} today={today} last={last} locked={locked} />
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
    <PlainButton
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
    </PlainButton>
  );
}
