"use client";

import { Label as LabelPrimitive } from "@ui-sdk/react/label";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { labelRecipe } from "./label-recipe";

/*
 * The ui-sdk Label in the portal's type, for a label that wraps its own
 * control, like a radio row. A form labels its control through `FieldLabel`
 * (ui/field.tsx).
 */

function Label({ className, ...props }: ComponentProps<typeof LabelPrimitive>) {
  return <LabelPrimitive className={cn(labelRecipe, className)} {...props} />;
}

export { Label };
