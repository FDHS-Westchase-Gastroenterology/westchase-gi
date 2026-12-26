"use client";

import { Separator as SeparatorPrimitive } from "@ui-sdk/react/separator";
import { cn } from "cn";
import type { ComponentProps } from "react";

/* The ui-sdk Separator as a hairline in the border token. */

function Separator({ className, ...props }: ComponentProps<typeof SeparatorPrimitive>) {
  return (
    <SeparatorPrimitive
      className={cn(
        "shrink-0 bg-border data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-px data-[orientation=vertical]:self-stretch",
        className,
      )}
      {...props}
    />
  );
}

export { Separator };
