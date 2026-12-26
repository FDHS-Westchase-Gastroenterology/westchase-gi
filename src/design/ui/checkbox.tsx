"use client";

import {
  CheckboxGroup as CheckboxGroupPrimitive,
  CheckboxIndicator,
  Checkbox as CheckboxPrimitive,
} from "@ui-sdk/react/checkbox";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { Check, Minus } from "@/design/icons";

/*
 * The ui-sdk Checkbox in WGI paint: a button in the checkbox role with a
 * hidden native input beside it, so a wrapping label works.
 *
 * Every color is a semantic token: `border-input` is line-3, `bg-primary` /
 * `text-primary-foreground` are navy and on-dark, `ring-ring` is teal-ink.
 * `checked="indeterminate"` wears the checked paint with a dash in place of
 * the tick, for a select-all box over a partly chosen list.
 */
const checkboxVariants = cva(
  [
    // Geometry: 16px box, a 4px corner, a wider invisible hit area
    "peer relative flex size-4 shrink-0 items-center justify-center rounded-[4px] after:absolute after:-inset-x-3 after:-inset-y-2",
    // Paper: line-3 hairline, no native outline
    "border border-input outline-none",
    // Checked: navy fill, on-dark check
    "data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground",
    // Mixed: the checked paint, a dash for the tick
    "data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground",
    // Focus: teal ring on the box; inside a choice card the card wears it instead
    "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input group-has-[:focus-visible]/field-label:data-checked:border-primary",
    // Disabled: the control and its field fade together
    "data-disabled:cursor-not-allowed data-disabled:opacity-50 group-has-disabled/field:opacity-50",
    // Invalid state
    "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary",
  ],
  {
    variants: {
      motion: {
        /* The micro beat: paint changes only, no travel. */
        wgi: "transition-[background-color,border-color,color] duration-[var(--motion-micro-duration)] ease-[var(--motion-exit)]",
        /* No transitions at all; no consumer today. */
        none: "transition-none",
      },
    },
    defaultVariants: {
      motion: "wgi",
    },
  },
);

function Checkbox({
  className,
  motion = "wgi",
  ...props
}: ComponentProps<typeof CheckboxPrimitive> & VariantProps<typeof checkboxVariants>) {
  return (
    <CheckboxPrimitive className={cn(checkboxVariants({ motion }), className)} {...props}>
      <CheckboxIndicator className="grid place-content-center text-current transition-none [&>svg]:size-3.5">
        <Check className="in-data-indeterminate:hidden" />
        <Minus className="hidden in-data-indeterminate:block" />
      </CheckboxIndicator>
    </CheckboxPrimitive>
  );
}

/** Checkboxes sharing one list of values; the one marked `parent` checks them all. */
function CheckboxGroup(props: ComponentProps<typeof CheckboxGroupPrimitive>) {
  return <CheckboxGroupPrimitive {...props} />;
}

export { Checkbox, CheckboxGroup };
