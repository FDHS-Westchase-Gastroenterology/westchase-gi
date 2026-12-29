"use client";

import { OTPInput, OTPInputGroup, OTPInputSlot } from "@ui-sdk/react/otp-input";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * A six-digit code, such as the one an authenticator app shows: the ui-sdk
 * OTP Input in the committed field recipe (input-variants.ts). One slot a
 * digit, in two groups of three the way the apps print it, so a code is
 * read off a phone and checked at a glance.
 *
 * It is one native input underneath: paste and autofill fill every slot,
 * `autoComplete="one-time-code"` lets a phone offer the code, and a form
 * posts it under `name` as six digits. A screen reader meets one field.
 *
 * Paper is the field's: white, a 1.5px line-2 border on radius-sm, 44px
 * wide and 52 tall so a digit has the room a code deserves. The slot typing
 * goes to wears the field's teal focus; an invalid code is coral. The caret
 * in an empty slot is drawn, not blinked.
 */

const GROUPS = [
  [0, 1, 2],
  [3, 4, 5],
] as const;

const slot = [
  // Geometry: a digit's box, the caret drawn inside it
  "relative grid h-13 w-11 place-items-center",
  // Paper: the field recipe
  "rounded-sm border-[1.5px] border-line-2 bg-white",
  // Ink: a code is read digit by digit
  "text-[1.375rem] leading-none font-semibold text-ink tabular-nums",
  "transition-[border-color,box-shadow] duration-200 ease-[ease]",
  // The slot typing goes to: the field's teal focus
  "data-active:border-teal-ink data-active:ring-3 data-active:ring-teal/25",
  // The caret in an empty slot
  "data-fake-caret:after:h-6 data-fake-caret:after:w-px data-fake-caret:after:bg-ink data-fake-caret:after:content-['']",
  // Refused: the Field around it says so
  "group-data-invalid/field:border-coral-600",
  "data-disabled:opacity-50",
];

function CodeInput({
  className,
  ...props
}: Omit<ComponentProps<typeof OTPInput>, "children" | "maxLength" | "pattern">) {
  return (
    <OTPInput
      maxLength={6}
      pattern="digits"
      className={cn("relative flex w-fit items-center gap-3", className)}
      {...props}
    >
      {GROUPS.map((group) => (
        <OTPInputGroup key={group[0]} className="flex gap-1.5">
          {group.map((index) => (
            <OTPInputSlot key={index} index={index} className={cn(slot)} />
          ))}
        </OTPInputGroup>
      ))}
    </OTPInput>
  );
}

export { CodeInput };
