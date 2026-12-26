"use client";

import { RadioGroup as RadioGroupPrimitive, Radio as RadioPrimitive } from "@ui-sdk/react/radio";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk RadioGroup: one choice among a few that are all visible at once
 * (HIG Toggles: radio buttons choose one of a small mutually exclusive set,
 * each labeled by the row it sits in). A row is a label wrapping the Radio
 * and its words.
 *
 * The mark is an inset ring rather than a disc with an indicator: a 1.5px
 * line-3 boundary at rest (≥3:1 on paper and mint), a 5px navy ring around a
 * white center when checked, so a checked one differs by more than color.
 *
 * Motion is its own axis. `wgi` (default) runs the ring's change on the micro
 * beat, on box-shadow alone, so an arrow key held through the rows retargets
 * from where the ring is. `none` has no transition.
 */
const radioVariants = cva(
  [
    // Geometry: a 16px mark, a wider invisible hit area
    "peer relative flex aspect-square size-4 shrink-0 rounded-full after:absolute after:-inset-x-3 after:-inset-y-2",
    // Paint: the line-3 boundary at rest, a navy ring around white when checked
    "bg-white shadow-[inset_0_0_0_1.5px_var(--color-line-3)] data-checked:shadow-[inset_0_0_0_5px_var(--color-navy)]",
    // Focus
    "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-teal-ink)]",
    // Disabled
    "data-disabled:cursor-not-allowed data-disabled:opacity-50",
  ],
  {
    variants: {
      motion: {
        wgi: "transition-[box-shadow] duration-[var(--motion-micro-duration)] ease-[var(--motion-exit)]",
        none: "transition-none",
      },
    },
    defaultVariants: { motion: "wgi" },
  },
);

function RadioGroup<T extends string>({
  className,
  ...props
}: ComponentProps<typeof RadioGroupPrimitive<T>>) {
  return <RadioGroupPrimitive<T> className={cn("grid w-full gap-2", className)} {...props} />;
}

function Radio({
  className,
  motion = "wgi",
  ...props
}: ComponentProps<typeof RadioPrimitive> & VariantProps<typeof radioVariants>) {
  return <RadioPrimitive className={cn(radioVariants({ motion }), className)} {...props} />;
}

export { Radio, RadioGroup };
