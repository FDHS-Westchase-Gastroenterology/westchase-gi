"use client";

import { useId, useState } from "react";

import { Clock } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/design/ui/popover";
import { TimeInput } from "@/design/ui/segment-inputs";
import { clockLabel, timeWithinDay } from "@/platform/time/record-card-time";

import "./booking.css";

/* Where an unset field starts: the hour the schedule usually opens, a step
   or two from anything nearby. */
const OPENING_TIME = "09:00";

/* The record card's start time: one trigger on the strip, and a popover
   over the month to type or step the time in. The popover edits a draft and
   Done, or Enter, is what reaches the card; Escape and a press elsewhere
   discard it, the same as the card around it. */
export function TimePicker({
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
    <div className="wgi-record-when">
      <span id={`${baseId}-label`} className="wgi-record-when-label">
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
        <PopoverContent paint="card" side="top" align="end" className="wgi-time-popover">
          <form
            action={() => {
              if (draft === null) return;
              onPick(draft);
              setOpen(false);
            }}
          >
            <PopoverTitle className="wgi-time-title">Choose a start time</PopoverTitle>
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
