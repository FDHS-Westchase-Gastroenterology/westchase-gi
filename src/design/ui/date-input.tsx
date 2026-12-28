"use client";

import { DateInput as DateInputPrimitive, DateInputSegment } from "@ui-sdk/react/date-input";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { inputSegmentRecipe, segmentInputRecipe } from "./segment-input-recipe";

/*
 * A date typed or stepped one part at a time: month, day, year. The value is
 * "YYYY-MM-DD", or null until every part is filled.
 */
function DateInput({
  className,
  ...props
}: Omit<ComponentProps<typeof DateInputPrimitive>, "children">) {
  return (
    <DateInputPrimitive className={cn(segmentInputRecipe, className)} {...props}>
      {({ segments }) =>
        segments.map((segment) => (
          <DateInputSegment
            key={segment.key}
            segment={segment}
            className={cn(inputSegmentRecipe)}
          />
        ))
      }
    </DateInputPrimitive>
  );
}

export { DateInput };
