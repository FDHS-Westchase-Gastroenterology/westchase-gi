"use client";

import {
  TimeInput as TimeInputPrimitive,
  TimeInputSegment as TimeInputSegmentPrimitive,
} from "@ui-sdk/react/time-input";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * A time of day typed or stepped one part at a time: the hour, the minute,
 * then AM or PM, the way staff say it aloud. The ui-sdk TimeInput in the
 * field recipe (input-variants.ts), whose ring stands round the whole time
 * while a teal wash marks the part being typed. The value is a 24-hour
 * "HH:MM", or null until every part is filled.
 */
function TimeInput({ className, children, ...props }: ComponentProps<typeof TimeInputPrimitive>) {
  return (
    <TimeInputPrimitive
      hourCycle={12}
      className={cn(
        "inline-flex min-h-11 w-fit items-center rounded-sm border-[1.5px] border-line-2 bg-white px-3 text-base text-ink tabular-nums",
        "transition-[border-color,box-shadow] duration-200 ease-[ease]",
        "focus-within:border-teal-ink focus-within:ring-3 focus-within:ring-teal/25",
        "data-disabled:pointer-events-none data-disabled:bg-input/50 data-disabled:opacity-50",
        "data-invalid:border-coral-600 data-invalid:ring-3 data-invalid:ring-coral-100",
        className,
      )}
      {...props}
    >
      {children ??
        (({ segments }) =>
          segments.map((segment) => <TimeInputSegment key={segment.key} segment={segment} />))}
    </TimeInputPrimitive>
  );
}

function TimeInputSegment({
  className,
  ...props
}: ComponentProps<typeof TimeInputSegmentPrimitive>) {
  return (
    <TimeInputSegmentPrimitive
      className={cn(
        "rounded-xs bg-transparent whitespace-pre outline-none placeholder:text-muted-ink",
        "not-data-[type=literal]:w-[2.25em] not-data-[type=literal]:py-1 not-data-[type=literal]:text-center",
        "selection:bg-transparent selection:text-inherit focus:bg-teal/20 data-[type=literal]:text-muted-ink",
        className,
      )}
      {...props}
    />
  );
}

export { TimeInput, TimeInputSegment };
