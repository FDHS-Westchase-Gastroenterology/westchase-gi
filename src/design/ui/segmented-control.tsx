"use client";

import type { ChangeDetails } from "@ui-sdk/core";
import {
  SegmentedControlItem,
  SegmentedControl as SegmentedControlPrimitive,
} from "@ui-sdk/react/segmented-control";
import type { SegmentedControlValueChangeReason } from "@ui-sdk/react/segmented-control";
import { cn } from "cn";
import type { ComponentProps } from "react";

interface ChoicePillOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  /** The language the label is written in, when it isn't the page's. */
  readonly lang?: string;
}

type ChoicePillsProps<Value extends string> = Omit<
  ComponentProps<typeof SegmentedControlPrimitive<Value>>,
  "children" | "defaultValue" | "onValueChange" | "value"
> & {
  readonly options: readonly ChoicePillOption<Value>[];
  readonly value: Value;
  readonly onValueChange?: (
    value: Value,
    details: ChangeDetails<SegmentedControlValueChangeReason>,
  ) => void;
};

/**
 * The ui-sdk SegmentedControl as separate pills: mutually exclusive choices
 * shown at once, one of them always chosen. It is a radio group underneath.
 * The pills wrap onto as many rows as they need, each as wide as its own
 * label, and the chosen one is navy, the patient site's selected ink.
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

export { ChoicePills };
