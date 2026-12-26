"use client";

/* Controllers for popups whose triggers live elsewhere: one tooltip or one
   popover serving every appointment, day or row on a surface, or a dialog
   opened from a search. Here rather
   than beside the wrappers, which export only components. */

export { createCalendarController } from "@ui-sdk/react/calendar";
export { createDialogController } from "@ui-sdk/react/dialog";
export type { DialogController, DialogFinalFocus } from "@ui-sdk/react/dialog";
export { createPopoverController } from "@ui-sdk/react/popover";
export type {
  PopoverController,
  PopoverOpenChangeReason,
  PopoverPayloadChangeReason,
} from "@ui-sdk/react/popover";
export { createTooltipController } from "@ui-sdk/react/tooltip";
export type { TooltipController } from "@ui-sdk/react/tooltip";
export type { ChangeDetails, VirtualAnchor } from "@ui-sdk/core";
