"use client";

import type { ChangeDetails } from "@ui-sdk/core";
import {
  SegmentedControlIndicator,
  SegmentedControlItem,
  SegmentedControl as SegmentedControlPrimitive,
} from "@ui-sdk/react/segmented-control";
import type { SegmentedControlValueChangeReason } from "@ui-sdk/react/segmented-control";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps, CSSProperties, ReactNode } from "react";

/*
 * The ui-sdk SegmentedControl: two to four mutually exclusive choices shown at
 * once, one of them always chosen. It is a radio group underneath, so a plain
 * form post submits `name=value`.
 *
 * Segments are equal width, so the indicator's place is the chosen index
 * alone (`--segment-index` / `--segment-count`) rather than the SDK's
 * measured box: the server render already shows the choice, and the slide is
 * a `translate`. Each label reserves its weight-600 width, so a choice never
 * resizes the control. `readOnly` keeps the choice and still submits it (a
 * locked draft); `disabled` dims and drops it.
 *
 * Paper is an axis. `track` (default) is a bare slate-100 track holding a
 * white, hairline-stroked indicator, 44px tall to match the Input recipe
 * beside it. `glass` is the Schedule's view switch: a white capsule under a
 * navy-200 stroke, 42px tall, whose indicator is the applied filter pill's
 * navy glass.
 *
 * Motion is its own axis. `wgi` (default) slides the indicator on the fast
 * beat, and a second choice retargets from wherever it is; `none` moves it
 * at once, for a choice made with a key.
 */
const segmentedControlVariants = cva(
  [
    // Geometry: a 4px inset holding equal segments
    "relative isolate grid w-full auto-cols-fr grid-flow-col p-1",
    // Invalid: the field's coral halo
    "aria-invalid:ring-3 aria-invalid:ring-coral-100",
    // Disabled: the whole control fades
    "data-disabled:opacity-60",
  ],
  {
    variants: {
      paper: {
        /* A bare slate-100 track, 44px; only the indicator carries a stroke. */
        track: "min-h-11 rounded-[0.5rem] bg-slate-100",
        /* A white capsule under a navy-200 stroke, 42px. */
        glass: "min-h-[2.625rem] rounded-full border border-navy-200 bg-white",
      },
      motion: {
        /* The fast beat for the indicator and the ink. */
        wgi: "[--segment-duration:var(--motion-fast-duration)] [--segment-ease:var(--motion-standard)]",
        /* No transitions at all: the Schedule's view switch when a key chose the view. */
        none: "[--segment-duration:0s] [--segment-ease:linear]",
      },
    },
    defaultVariants: {
      paper: "track",
      motion: "wgi",
    },
  },
);

const segmentVariants = cva(
  [
    // Geometry: fills its column, sits above the indicator
    "relative z-10 flex min-w-0 cursor-pointer items-center justify-center gap-2",
    // An option's icon keeps the ink and a 16px box
    "[&_svg]:size-4 [&_svg]:shrink-0",
    // Ink: slate-700 at rest, the chosen segment in slate-950 and semibold
    "text-[0.875rem] leading-none font-normal whitespace-nowrap text-slate-700 select-none",
    "data-checked:font-semibold data-checked:text-slate-950",
    "transition-[color] duration-[var(--segment-duration)] ease-[var(--segment-ease)]",
    // Hover: a darker ink on an unchosen segment
    "hover:not-data-checked:not-data-readonly:not-data-disabled:text-slate-950",
    // Focus: the recipe teal ring on the focused segment
    "outline-none focus-visible:ring-2 focus-visible:ring-teal-ink",
    // Read-only: no pointer affordance. Disabled: none either, and no hover ink
    "data-readonly:cursor-default data-disabled:cursor-default",
  ],
  {
    variants: {
      paper: {
        track: "rounded-[0.375rem] px-1",
        glass: "min-h-8 rounded-full px-4",
      },
    },
    defaultVariants: { paper: "track" },
  },
);

const indicatorVariants = cva(
  [
    // Geometry: one segment wide, moved by the chosen index
    "pointer-events-none absolute inset-y-1 left-1",
    "w-[calc((100%-0.5rem)/var(--segment-count))] translate-x-[calc(100%*var(--segment-index))]",
    "transition-[translate] duration-[var(--segment-duration)] ease-[var(--segment-ease)]",
  ],
  {
    variants: {
      paper: {
        track:
          "rounded-[0.375rem] border border-slate-200 bg-white shadow-[0_1px_2px_rgb(27_42_58/0.12)]",
        glass:
          "rounded-full border-[1.2px] border-navy-800 bg-linear-to-b from-navy-50 to-navy-100 shadow-[inset_0_1px_0_rgb(255_255_255/0.8)]",
      },
    },
    defaultVariants: { paper: "track" },
  },
);

export interface SegmentedControlOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  /** A glyph drawn before the label, such as the Hours sheet's scope icons. */
  readonly icon?: ReactNode;
}

type SegmentedControlProps<Value extends string> = Omit<
  ComponentProps<typeof SegmentedControlPrimitive<Value>>,
  "children" | "defaultValue" | "onValueChange" | "style" | "value"
> &
  VariantProps<typeof segmentedControlVariants> & {
    readonly options: readonly SegmentedControlOption<Value>[];
    readonly value: Value;
    readonly onValueChange?: (
      value: Value,
      details: ChangeDetails<SegmentedControlValueChangeReason>,
    ) => void;
  };

function SegmentedControl<Value extends string>({
  className,
  paper = "track",
  motion = "wgi",
  options,
  value,
  onValueChange,
  ...props
}: SegmentedControlProps<Value>) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  /* The indicator's geometry reads these two custom properties. */
  const place: CSSProperties & Record<`--${string}`, string> = {
    "--segment-count": String(options.length),
    "--segment-index": String(index),
  };
  return (
    <SegmentedControlPrimitive<Value>
      value={value}
      onValueChange={(next, details) => {
        if (next !== null) onValueChange?.(next, details);
      }}
      className={cn(segmentedControlVariants({ paper, motion }), className)}
      style={place}
      {...props}
    >
      <SegmentedControlIndicator className={indicatorVariants({ paper })} />
      {options.map((option) => (
        <SegmentedControlItem
          key={option.value}
          value={option.value}
          className={segmentVariants({ paper })}
        >
          {option.icon}
          <span
            data-label={option.label}
            className="flex flex-col items-center after:invisible after:h-0 after:overflow-hidden after:font-semibold after:content-[attr(data-label)]"
          >
            {option.label}
          </span>
        </SegmentedControlItem>
      ))}
    </SegmentedControlPrimitive>
  );
}

interface ChoicePillOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  /** The language the label is written in, when it isn't the page's. */
  readonly lang?: string;
}

type ChoicePillsProps<Value extends string> = Omit<
  SegmentedControlProps<Value>,
  "motion" | "options" | "paper"
> & { readonly options: readonly ChoicePillOption<Value>[] };

/**
 * The same choice as separate pills that wrap onto as many rows as they need,
 * each as wide as its own label. With no shared track there is no indicator
 * to slide: the chosen pill is navy, the patient site's selected ink.
 */
function ChoicePills<Value extends string>({
  className,
  options,
  onValueChange,
  ...props
}: ChoicePillsProps<Value>) {
  return (
    <SegmentedControlPrimitive<Value>
      onValueChange={(next, details) => {
        if (next !== null) onValueChange?.(next, details);
      }}
      className={cn("flex flex-wrap justify-center gap-2", className)}
      {...props}
    >
      {options.map(({ value, label, lang }) => (
        <SegmentedControlItem
          key={value}
          value={value}
          lang={lang}
          className={cn(
            "cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-[0.9rem] font-bold text-body",
            "shadow-[inset_0_0_0_1.5px_var(--color-line-2)] transition-colors hover:bg-mint",
            "data-checked:bg-navy data-checked:text-on-dark data-checked:shadow-none",
          )}
        >
          {label}
        </SegmentedControlItem>
      ))}
    </SegmentedControlPrimitive>
  );
}

export { ChoicePills, SegmentedControl };
