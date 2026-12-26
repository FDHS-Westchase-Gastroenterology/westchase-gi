"use client";

import {
  TimeInput as TimeInputPrimitive,
  TimeInputSegment as TimeInputSegmentPrimitive,
} from "@ui-sdk/react/time-input";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { inputSegmentRecipe, segmentInputRecipe } from "./segment-input-recipe";

/*
 * A time of day typed or stepped one part at a time: the hour, the minute,
 * then AM or PM, the way staff say it aloud. The value is a 24-hour "HH:MM",
 * or null until every part is filled.
 */
function TimeInput({ className, children, ...props }: ComponentProps<typeof TimeInputPrimitive>) {
  return (
    <TimeInputPrimitive hourCycle={12} className={cn(segmentInputRecipe, className)} {...props}>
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
  return <TimeInputSegmentPrimitive className={cn(inputSegmentRecipe, className)} {...props} />;
}

export { TimeInput, TimeInputSegment };
