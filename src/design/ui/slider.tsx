"use client";

import {
  SliderControl,
  SliderIndicator,
  Slider as SliderPrimitive,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider";
import { cn } from "cn";
import type { ComponentProps } from "react";

/* Multi-thumb hours range slider: a 22px mint working-window bar with 3×10 end grips on a
   transparent track (the hour ruler sits behind it). Motion: none (1:1 pointer tracking). */

const thumbClasses = cn(
  "block h-[22px] w-3 shrink-0 cursor-ew-resize rounded-[4px] select-none outline-none",
  "has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-[var(--color-teal-ink)]",
  "data-disabled:pointer-events-none",
  "before:absolute before:top-[6px] before:h-[10px] before:w-[3px] before:rounded-[2px] before:bg-[var(--color-mint-700)] before:opacity-50",
  "data-[index='0']:before:left-[9px] data-[index='1']:before:right-[9px]",
  "hover:before:opacity-90 data-dragging:before:opacity-90",
);

type SliderProps = Omit<ComponentProps<typeof SliderPrimitive<number[]>>, "children" | "value"> & {
  readonly value: number[];
  /** Each thumb's accessible name, first thumb first. */
  readonly thumbLabels: readonly string[];
};

export function Slider({ className, value, thumbLabels, ...props }: SliderProps) {
  return (
    <SliderPrimitive<number[]> className={cn("w-full", className)} value={value} {...props}>
      <SliderControl className="relative flex w-full touch-none items-center select-none data-disabled:opacity-50">
        <SliderTrack className="relative h-[22px] w-full bg-transparent select-none">
          <SliderIndicator className="h-full rounded-[7px] border border-[var(--color-mint-500)] bg-linear-to-b from-[var(--color-mint-100)] to-[var(--color-mint-200)] select-none" />
          {thumbLabels.map((label, index) => (
            <SliderThumb key={label} index={index} aria-label={label} className={thumbClasses} />
          ))}
        </SliderTrack>
      </SliderControl>
    </SliderPrimitive>
  );
}
