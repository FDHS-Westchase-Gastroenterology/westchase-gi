"use client";

import { DateInput as DateInputPrimitive, DateInputSegment } from "@ui-sdk/react/date-input";
import { TimeInput as TimeInputPrimitive, TimeInputSegment } from "@ui-sdk/react/time-input";
import { cn } from "cn";
import type { ComponentProps } from "react";

/* Field recipe for a value typed one segment at a time (DateInput and TimeInput). */

const rootClasses = [
  "inline-flex min-h-11 w-fit items-center rounded-sm border-[1.5px] border-line-2 bg-white px-3 text-base text-ink tabular-nums",
  "transition-[border-color,box-shadow] duration-200 ease-[ease]",
  "focus-within:border-teal-ink focus-within:ring-3 focus-within:ring-teal/25",
  "data-disabled:pointer-events-none data-disabled:bg-input/50 data-disabled:opacity-50",
  "data-invalid:border-coral-600 data-invalid:ring-3 data-invalid:ring-coral-100",
];

const segmentClasses = cn(
  "rounded-xs bg-transparent whitespace-pre outline-none placeholder:text-muted-ink",
  "not-data-[type=literal]:w-[2.25em] not-data-[type=literal]:py-1 not-data-[type=literal]:text-center data-[type=year]:w-[3.25em]",
  "selection:bg-transparent selection:text-inherit focus:bg-teal/20 data-[type=literal]:text-muted-ink",
);

/** A date typed or stepped one part at a time ("YYYY-MM-DD" or null). */
export function DateInput({
  className,
  ...props
}: Omit<ComponentProps<typeof DateInputPrimitive>, "children">) {
  return (
    <DateInputPrimitive className={cn(rootClasses, className)} {...props}>
      {({ segments }) =>
        segments.map((segment) => (
          <DateInputSegment key={segment.key} segment={segment} className={segmentClasses} />
        ))
      }
    </DateInputPrimitive>
  );
}

/** A 12-hour time of day typed or stepped one part at a time ("HH:MM" or null). */
export function TimeInput({
  className,
  ...props
}: Omit<ComponentProps<typeof TimeInputPrimitive>, "children">) {
  return (
    <TimeInputPrimitive hourCycle={12} className={cn(rootClasses, className)} {...props}>
      {({ segments }) =>
        segments.map((segment) => (
          <TimeInputSegment key={segment.key} segment={segment} className={segmentClasses} />
        ))
      }
    </TimeInputPrimitive>
  );
}
