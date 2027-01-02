"use client";

import {
  PasswordInput as PasswordInputPrimitive,
  PasswordInputControl as PasswordInputControlPrimitive,
  PasswordInputToggle as PasswordInputTogglePrimitive,
} from "@ui-sdk/react/password-input";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { Eye, EyeOff } from "@/design/icons";

import { classed } from "./classed";
import { inputVariants } from "./input-variants";

/*
 * The ui-sdk PasswordInput in the committed field recipe, with the show and
 * hide button inside the field's own edge as a 44px target. Submitting the
 * form, resetting it or leaving the page hides the password again.
 */

const PasswordInput = classed(PasswordInputPrimitive, "relative");

const PasswordInputControl = classed(PasswordInputControlPrimitive, [
  inputVariants(),
  // Edge draws its own reveal button; ours replaces it.
  "pe-12 [&::-ms-reveal]:hidden",
]);

function PasswordInputToggle({
  className,
  ...props
}: ComponentProps<typeof PasswordInputTogglePrimitive>) {
  return (
    <PasswordInputTogglePrimitive
      aria-label="Show password"
      className={cn(
        "absolute inset-y-0 end-0 inline-flex w-11 items-center justify-center rounded-sm text-muted-ink outline-none hover:text-ink focus-visible:ring-3 focus-visible:ring-teal/25 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-[1.125rem]",
        className,
      )}
      {...props}
    >
      {(state) => (state.visible ? <EyeOff /> : <Eye />)}
    </PasswordInputTogglePrimitive>
  );
}

export { PasswordInput, PasswordInputControl, PasswordInputToggle };
