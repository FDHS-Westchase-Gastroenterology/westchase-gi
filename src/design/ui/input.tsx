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

export {
  Input,
  /** The ui-sdk Input with no recipe, for a field its own screen's stylesheet paints. */
  InputPrimitive as PlainInput,
};
