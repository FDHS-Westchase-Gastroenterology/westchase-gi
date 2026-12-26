import { Input as InputPrimitive } from "@ui-sdk/react/input";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Input in the committed field recipe. White paper, a 1.5px line-2
 * border on the brand radius-sm, teal focus (teal's one meaning: the finger
 * tracking a line), and the 44px minimum target. Invalid is a coral-600
 * stroke with a coral-100 halo; the fix under the field is set in coral-700
 * (--destructive), never coral-600, which is too light for text.
 */
const inputVariants = cva(
  [
    // Geometry: full width, 44px minimum target
    "min-h-11 w-full min-w-0",
    // Paper: white, 1.5px line-2 hairline, brand radius-sm
    "rounded-sm border-[1.5px] border-line-2 bg-white px-4 py-3",
    // Ink: committed type, muted placeholder, no native outline
    "text-base text-ink outline-none placeholder:text-muted-ink",
    // File inputs: the picker button
    "file:inline-flex file:border-0 file:bg-transparent file:text-sm file:font-semibold file:text-foreground",
    // Focus: teal, the finger tracking a line
    "focus-visible:border-teal-ink focus-visible:ring-3 focus-visible:ring-teal/25",
    // Read-only: the draft is held while it saves; quiet paper, no text cursor
    "read-only:cursor-default read-only:bg-slate-50",
    // Disabled state
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50",
    // Invalid state
    "aria-invalid:border-coral-600 aria-invalid:ring-3 aria-invalid:ring-coral-100",
  ],
  {
    variants: {
      motion: {
        /* Border and focus ring fade at 200ms. Worn by every field unless
           told otherwise. */
        wgi: "transition-[border-color,box-shadow] duration-200 ease-[ease]",
        /* No transitions at all; no consumer today. */
        none: "transition-none",
      },
    },
    defaultVariants: {
      motion: "wgi",
    },
  },
);

function Input({
  className,
  motion = "wgi",
  ...props
}: ComponentProps<typeof InputPrimitive> & VariantProps<typeof inputVariants>) {
  return <InputPrimitive className={cn(inputVariants({ motion }), className)} {...props} />;
}

/** The input's motion axis: the authored field physics, or none. */
type InputMotion = NonNullable<VariantProps<typeof inputVariants>["motion"]>;

export { Input };
export type { InputMotion };
