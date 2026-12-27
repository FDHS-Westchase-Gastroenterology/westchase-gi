"use client";

import {
  Dialog as DialogPrimitive,
  DialogBackdrop as DialogBackdropPrimitive,
  DialogClose as DialogClosePrimitive,
  DialogContent as DialogContentPrimitive,
  DialogDescription as DialogDescriptionPrimitive,
  DialogTitle as DialogTitlePrimitive,
  DialogTrigger as DialogTriggerPrimitive,
} from "@ui-sdk/react/dialog";
import {
  Drawer as DrawerPrimitive,
  DrawerContent as DrawerContentPrimitive,
  DrawerTrigger as DrawerTriggerPrimitive,
} from "@ui-sdk/react/drawer";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { KeyedPopup, useInstant, useKeyedPopup } from "./keyed-popup";

/*
 * The ui-sdk Dialog and Drawer. A dialog holds a task, and a drawer slides in
 * from an edge. Each traps focus, makes the page behind it inert and names
 * itself from its title and description.
 *
 * What lives here is placement and `data-instant` (the keyboard acted,
 * keyed-popup), on the content and on the dim behind it. Paper, size and
 * motion belong to the site's own stylesheet (src/app/globals.css).
 *
 * The backdrop is a part of its own, a sibling before the content, so a
 * dialog that needs a lighter dim says so with a class.
 */

function Dialog({
  onOpenChange,
  onOpenChangeComplete,
  onPayloadChange,
  ...props
}: ComponentProps<typeof DialogPrimitive>) {
  const { keyed, handlers } = useKeyedPopup(
    { onOpenChange, onOpenChangeComplete, onPayloadChange },
    { mountedOpen: props.open ?? props.defaultOpen ?? false },
  );
  return (
    <KeyedPopup value={keyed}>
      <DialogPrimitive {...props} {...handlers} />
    </KeyedPopup>
  );
}

function DialogTrigger(props: ComponentProps<typeof DialogTriggerPrimitive>) {
  return <DialogTriggerPrimitive {...props} />;
}

function DialogBackdrop({ className, ...props }: ComponentProps<typeof DialogBackdropPrimitive>) {
  const instant = useInstant();
  return (
    <DialogBackdropPrimitive className={cn("fixed inset-0", className)} {...instant} {...props} />
  );
}

/** `children` may read the payload the dialog was opened with. */
function DialogContent<Payload = unknown>({
  className,
  ...props
}: ComponentProps<typeof DialogContentPrimitive<Payload>>) {
  const instant = useInstant();
  return (
    <DialogContentPrimitive<Payload>
      className={cn("fixed inset-0 m-auto h-fit outline-none", className)}
      {...instant}
      {...props}
    />
  );
}

function DialogTitle(props: ComponentProps<typeof DialogTitlePrimitive>) {
  return <DialogTitlePrimitive {...props} />;
}

function DialogDescription(props: ComponentProps<typeof DialogDescriptionPrimitive>) {
  return <DialogDescriptionPrimitive {...props} />;
}

function DialogClose(props: ComponentProps<typeof DialogClosePrimitive>) {
  return <DialogClosePrimitive {...props} />;
}

function Drawer({
  onOpenChange,
  onOpenChangeComplete,
  onPayloadChange,
  ...props
}: ComponentProps<typeof DrawerPrimitive>) {
  const { keyed, handlers } = useKeyedPopup(
    { onOpenChange, onOpenChangeComplete, onPayloadChange },
    { mountedOpen: props.open ?? props.defaultOpen ?? false },
  );
  return (
    <KeyedPopup value={keyed}>
      <DrawerPrimitive {...props} {...handlers} />
    </KeyedPopup>
  );
}

function DrawerTrigger(props: ComponentProps<typeof DrawerTriggerPrimitive>) {
  return <DrawerTriggerPrimitive {...props} />;
}

function DrawerContent<Payload = unknown>(
  props: ComponentProps<typeof DrawerContentPrimitive<Payload>>,
) {
  const instant = useInstant();
  return <DrawerContentPrimitive<Payload> {...instant} {...props} />;
}

export {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Drawer,
  DrawerContent,
  DrawerTrigger,
};
