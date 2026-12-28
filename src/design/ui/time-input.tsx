"use client";

import { TimeInput as TimeInputPrimitive, TimeInputSegment } from "@ui-sdk/react/time-input";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { inputSegmentRecipe, segmentInputRecipe } from "./segment-input-recipe";

/*
 * A time of day typed or stepped one part at a time: the hour, the minute,
 * then AM or PM, the way staff say it aloud. The value is a 24-hour "HH:MM",
 * or null until every part is filled.
 */
function TimeInput({
  className,
  ...props
}: Omit<ComponentProps<typeof TimeInputPrimitive>, "children">) {
  return (
    <TimeInputPrimitive hourCycle={12} className={cn(segmentInputRecipe, className)} {...props}>
      {({ segments }) =>
        segments.map((segment) => (
          <TimeInputSegment
            key={segment.key}
            segment={segment}
            className={cn(inputSegmentRecipe)}
          />
        ))
      }
    </TimeInputPrimitive>
  );
}

export { TimeInput };
