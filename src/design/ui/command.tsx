"use client";

import {
  Command,
  CommandInput as CommandInputPrimitive,
  CommandItem as CommandItemPrimitive,
  CommandList as CommandListPrimitive,
  CommandStatus,
} from "@ui-sdk/react/command";
import type { ComponentProps } from "react";

import { classed } from "./classed";
import { Input } from "./input";

/*
 * A search over a list that stays on the page: the arrow keys walk the
 * list while focus stays in the field, and Return runs the highlighted
 * item — the week's open-time card picks its patient this way (issue
 * #360). The ui-sdk Command in the portal's paint. A list that opens
 * under its field is a combobox.
 *
 * - The field is the committed Input recipe (ui/input).
 * - Picking an item is the action, so no item shows as chosen. The
 *   highlight follows the keyboard and the pointer alike
 *   (data-highlighted); its paint, and the list's size, are the consumer's.
 * - Status is the polite live region that announces the list's state. It
 *   stays mounted; its children change.
 */

function CommandInput(props: ComponentProps<typeof CommandInputPrimitive>) {
  return <CommandInputPrimitive render={<Input />} {...props} />;
}

const CommandList = classed(CommandListPrimitive, "overflow-y-auto overscroll-contain");

const CommandItem = classed(CommandItemPrimitive, "cursor-default outline-hidden select-none");

export { Command, CommandInput, CommandItem, CommandList, CommandStatus };
