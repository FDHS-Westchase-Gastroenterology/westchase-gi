"use client";

import {
  ToolbarButton as ToolbarButtonPrimitive,
  Toolbar as ToolbarPrimitive,
} from "@ui-sdk/react/toolbar";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Toolbar: a row of controls with one tab stop, the arrow keys
 * moving between them. It wraps when the row runs out. The screen that holds
 * it paints the buttons, because each one matches its own frame.
 */
function Toolbar({ className, ...props }: ComponentProps<typeof ToolbarPrimitive>) {
  return (
    <ToolbarPrimitive className={cn("flex flex-wrap items-center gap-2", className)} {...props} />
  );
}

function ToolbarButton(props: ComponentProps<typeof ToolbarButtonPrimitive>) {
  return <ToolbarButtonPrimitive {...props} />;
}

export { Toolbar, ToolbarButton };
