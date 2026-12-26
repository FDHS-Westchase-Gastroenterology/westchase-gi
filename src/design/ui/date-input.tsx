"use client";

import {
  DateInput as DateInputPrimitive,
  DateInputSegment as DateInputSegmentPrimitive,
} from "@ui-sdk/react/date-input";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { inputSegmentRecipe, segmentInputRecipe } from "./segment-input-recipe";

/*
 * A date typed or stepped one part at a time: month, day, year. The value is
 * "YYYY-MM-DD", or null until every part is filled.
 */
function DateInput({ className, children, ...props }: ComponentProps<typeof DateInputPrimitive>) {
  return (
    <DateInputPrimitive className={cn(segmentInputRecipe, className)} {...props}>
      {children ??
        (({ segments }) =>
          segments.map((segment) => <DateInputSegment key={segment.key} segment={segment} />))}
    </DateInputPrimitive>
  );
}

function DateInputSegment({
  className,
  ...props
}: ComponentProps<typeof DateInputSegmentPrimitive>) {
  return <DateInputSegmentPrimitive className={cn(inputSegmentRecipe, className)} {...props} />;
}

export { DateInput, DateInputSegment };
