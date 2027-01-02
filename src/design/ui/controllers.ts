"use client";

/* Controllers and async option helpers for popups and pickers whose triggers live elsewhere. */

export { useAsyncOptions } from "@ui-sdk/react/async-options";
export { createCalendarController } from "@ui-sdk/react/calendar";
export { createDialogController } from "@ui-sdk/react/dialog";
export type { DialogController, DialogFinalFocus } from "@ui-sdk/react/dialog";
export { createPopoverController } from "@ui-sdk/react/popover";
export type { PopoverController, PopoverOpenChangeReason } from "@ui-sdk/react/popover";
export { createTooltipController } from "@ui-sdk/react/tooltip";
export type { TooltipController } from "@ui-sdk/react/tooltip";
export type { ChangeDetails, VirtualAnchor } from "@ui-sdk/core";

export interface CalendarBounds {
  readonly min?: string;
  readonly max?: string;
}

/** Whether a day sits in a month the bounds rule out whole. */
export function isBeyondBounds(date: string, { min, max }: CalendarBounds): boolean {
  const month = date.slice(0, 7);
  return (
    (min !== undefined && month < min.slice(0, 7)) || (max !== undefined && month > max.slice(0, 7))
  );
}
