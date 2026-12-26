"use client";

import { Label as LabelPrimitive } from "@ui-sdk/react/label";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Label in the portal's type: semibold ink, and a flex row that lets
 * a label hold an icon beside its text. A form labels its control through
 * `FieldLabel` (ui/field.tsx).
 */

function Label({ className, ...props }: ComponentProps<typeof LabelPrimitive>) {
  return (
    <LabelPrimitive
      className={cn(
        "flex items-center gap-2 text-sm leading-none font-semibold text-ink select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
