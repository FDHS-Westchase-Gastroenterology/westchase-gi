"use client";

import {
  Combobox as ComboboxPrimitive,
  ComboboxContent as ComboboxContentPrimitive,
  ComboboxInput as ComboboxInputPrimitive,
  ComboboxItem as ComboboxItemPrimitive,
  ComboboxList as ComboboxListPrimitive,
  ComboboxStatus as ComboboxStatusPrimitive,
} from "@ui-sdk/react/combobox";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { Input } from "./input";
import type { InputMotion } from "./input-variants";

/*
 * A combobox: a field that narrows a list as it is typed into, the arrow
 * keys walking the list while focus stays in the field, Return picking
 * the highlighted item — the week's open-time card picks its patient this
 * way (issue #360), and the Schedule's toolbar finds a person (issue
 * #356). The ui-sdk Combobox in the portal's paint.
 *
 * - The field is the committed Input recipe (ui/input), and it carries no
 *   trigger or clear button: Escape clears it. A consumer whose field is
 *   drawn as a pill passes the pill to ComboboxContent as its `anchor`.
 * - The list's paint and size belong to the consumer. It opens as the user
 *   types and answers every keystroke, so it has no motion: motion there
 *   only lags it. A popup with nothing to list says why in its own words.
 * - Status is the polite live region that announces the list's state
 *   ("Searching…", "3 patients"). It stays mounted; its children change.
 * - There is no check mark: picking an item is the action, so no item
 *   shows as chosen.
 *
 * An item's highlight follows the keyboard and the pointer alike
 * (data-highlighted); a surface whose rows have their own paint restates
 * the accent fill.
 */
function Combobox<Value = string>(props: ComponentProps<typeof ComboboxPrimitive<Value>>) {
  return <ComboboxPrimitive<Value> {...props} />;
}

function ComboboxInput({
  motion,
  ...props
}: ComponentProps<typeof ComboboxInputPrimitive> & { readonly motion?: InputMotion }) {
  return <ComboboxInputPrimitive render={<Input motion={motion} />} {...props} />;
}

/* Placed under the field, or under `anchor`, and fitted to the room left in
   the viewport; the consumer's class sets its width and paint. */
function ComboboxContent({
  className,
  sideOffset = 6,
  align = "start",
  collisionPadding = 12,
  ...props
}: ComponentProps<typeof ComboboxContentPrimitive>) {
  return (
    <ComboboxContentPrimitive
      sideOffset={sideOffset}
      align={align}
      collisionPadding={collisionPadding}
      className={cn(
        "max-h-(--available-height) max-w-(--available-width) overflow-hidden border-0 p-0 outline-none",
        "bg-popover text-popover-foreground",
        className,
      )}
      {...props}
    />
  );
}

function ComboboxList({ className, ...props }: ComponentProps<typeof ComboboxListPrimitive>) {
  return (
    <ComboboxListPrimitive
      className={cn("scroll-py-1 overflow-y-auto overscroll-contain data-empty:hidden", className)}
      {...props}
    />
  );
}

function ComboboxItem<Value = string>({
  className,
  ...props
}: ComponentProps<typeof ComboboxItemPrimitive<Value>>) {
  return (
    <ComboboxItemPrimitive<Value>
      className={cn(
        "relative flex w-full cursor-default items-center gap-2 outline-hidden select-none",
        "data-highlighted:bg-accent data-highlighted:text-accent-foreground",
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function ComboboxStatus(props: ComponentProps<typeof ComboboxStatusPrimitive>) {
  return <ComboboxStatusPrimitive {...props} />;
}

export { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList, ComboboxStatus };
