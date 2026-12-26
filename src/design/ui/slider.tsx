"use client";

import {
  SliderControl,
  SliderIndicator,
  Slider as SliderPrimitive,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Slider with a thumb per value. Its consumer is a provider's hours:
 * each working window is a two-thumb range whose ends staff drag along an
 * hour ruler (HIG Sliders: the filled span between the thumbs, live feedback
 * while dragging, and the exact value as text, which each thumb announces).
 *
 * Thumbs sit centered on their values, so the track's width maps the range
 * [min, max] to pixels with no thumb-width inset, and a value sits exactly
 * under its place on the ruler.
 *
 * `tone` is the paint. `default` is a thin track in brand tokens. `hours` is
 * the working-window bar: a 22px mint span with a mint-500 edge and 7px
 * corners, its thumbs the 3×10 grips inside each end, on a transparent track
 * (the ruler's hour lines sit behind it).
 *
 * Motion: none. A slider tracks the pointer 1:1, so nothing on it eases.
 */
const trackVariants = cva("relative w-full select-none", {
  variants: {
    tone: {
      default: "h-1 rounded-full bg-[var(--color-line)]",
      hours: "h-[22px] bg-transparent",
    },
  },
  defaultVariants: { tone: "default" },
});

const indicatorVariants = cva("h-full select-none", {
  variants: {
    tone: {
      default: "rounded-full bg-primary",
      hours:
        "rounded-[7px] border border-[var(--color-mint-500)] bg-linear-to-b from-[var(--color-mint-100)] to-[var(--color-mint-200)]",
    },
  },
  defaultVariants: { tone: "default" },
});

const thumbVariants = cva(
  [
    "block shrink-0 select-none outline-none",
    // Focus lands on the native range input inside the thumb
    "has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-[var(--color-teal-ink)]",
    "data-disabled:pointer-events-none",
  ],
  {
    variants: {
      tone: {
        default:
          "size-3 rounded-full border border-[var(--color-teal-ink)] bg-white after:absolute after:-inset-2",
        /* A 12×22 grab target centered on the bar's end; the visible grip is
           the 3×10 rule drawn 3px inside the bar, toward its middle. */
        hours: [
          "h-[22px] w-3 cursor-ew-resize rounded-[4px]",
          "before:absolute before:top-[6px] before:h-[10px] before:w-[3px] before:rounded-[2px] before:bg-[var(--color-mint-700)] before:opacity-50",
          "data-[index='0']:before:left-[9px] data-[index='1']:before:right-[9px]",
          "hover:before:opacity-90 data-dragging:before:opacity-90",
        ],
      },
    },
    defaultVariants: { tone: "default" },
  },
);

type SliderProps = Omit<ComponentProps<typeof SliderPrimitive<number[]>>, "children" | "value"> &
  VariantProps<typeof trackVariants> & {
    readonly value: number[];
    /** Each thumb's accessible name, first thumb first. */
    readonly thumbLabels: readonly string[];
  };

function Slider({ className, value, tone = "default", thumbLabels, ...props }: SliderProps) {
  return (
    <SliderPrimitive<number[]> className={cn("w-full", className)} value={value} {...props}>
      <SliderControl className="relative flex w-full touch-none items-center select-none data-disabled:opacity-50">
        <SliderTrack className={trackVariants({ tone })}>
          <SliderIndicator className={indicatorVariants({ tone })} />
          {thumbLabels.map((label, index) => (
            <SliderThumb
              key={label}
              index={index}
              aria-label={label}
              className={thumbVariants({ tone })}
            />
          ))}
        </SliderTrack>
      </SliderControl>
    </SliderPrimitive>
  );
}

export { Slider };
