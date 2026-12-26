import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { buttonVariants } from "./button-variants";

/* The ui-sdk Button in the WGI recipe. The recipe itself lives in
   button-variants.ts so zero-JS anchors can wear it without this client
   component. */
function Button({
  className,
  variant = "default",
  size = "default",
  motion = "wgi",
  ...props
}: ComponentProps<typeof ButtonPrimitive> & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      className={cn(buttonVariants({ motion, variant, size, className }))}
      {...props}
    />
  );
}

/** The ui-sdk Button with no recipe, for a control its own screen's stylesheet paints. */
function PlainButton(props: ComponentProps<typeof ButtonPrimitive>) {
  return <ButtonPrimitive {...props} />;
}

export { Button, PlainButton };
