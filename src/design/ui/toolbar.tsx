"use client";

import { ToolbarButton, Toolbar as ToolbarPrimitive } from "@ui-sdk/react/toolbar";

import { classed } from "./classed";

/*
 * The ui-sdk Toolbar: a row of controls with one tab stop, the arrow keys
 * moving between them. It wraps when the row runs out. The screen that holds
 * it paints the buttons, because each one matches its own frame.
 */
const Toolbar = classed(ToolbarPrimitive, "flex flex-wrap items-center gap-2");

export { Toolbar, ToolbarButton };
