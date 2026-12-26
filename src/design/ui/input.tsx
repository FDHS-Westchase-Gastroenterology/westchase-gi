import { Input as InputPrimitive } from "@ui-sdk/react/input";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { inputVariants } from "./input-variants";

/** The ui-sdk Input in the committed field recipe (input-variants.ts). */
function Input({
  className,
  motion = "wgi",
  ...props
}: ComponentProps<typeof InputPrimitive> & VariantProps<typeof inputVariants>) {
  return <InputPrimitive className={cn(inputVariants({ motion }), className)} {...props} />;
}

/** The ui-sdk Input with no recipe, for a field its own screen's stylesheet paints. */
function PlainInput(props: ComponentProps<typeof InputPrimitive>) {
  return <InputPrimitive {...props} />;
}

export { Input, PlainInput };
