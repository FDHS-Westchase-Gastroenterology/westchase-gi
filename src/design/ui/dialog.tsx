"use client";

import {
  AlertDialog as AlertDialogPrimitive,
  AlertDialogBackdrop as AlertDialogBackdropPrimitive,
  AlertDialogClose as AlertDialogClosePrimitive,
  AlertDialogContent as AlertDialogContentPrimitive,
  AlertDialogDescription as AlertDialogDescriptionPrimitive,
  AlertDialogTitle as AlertDialogTitlePrimitive,
} from "@ui-sdk/react/alert-dialog";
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
  DrawerBackdrop as DrawerBackdropPrimitive,
  DrawerClose as DrawerClosePrimitive,
  DrawerContent as DrawerContentPrimitive,
  DrawerDescription as DrawerDescriptionPrimitive,
  DrawerTitle as DrawerTitlePrimitive,
  DrawerTrigger as DrawerTriggerPrimitive,
} from "@ui-sdk/react/drawer";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { KeyedPopup, useInstant, useKeyedPopup } from "./keyed-popup";

/*
 * The ui-sdk Dialog, Alert Dialog and Drawer. A dialog holds a task, an
 * alert dialog asks a question only a button answers, and a drawer slides in
 * from an edge. Each traps focus, makes the page behind it inert and names
 * itself from its title and description.
 *
 * What lives here is placement and `data-instant` (the keyboard acted,
 * keyed-popup), on the content and on the dim behind it. Paper, size and
 * motion belong to the product's own stylesheet: the portal's one modal
 * grammar is `.portal-confirm-dialog` (portal-workbench.css), and the
 * patient site paints its own.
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

function AlertDialog({
  onOpenChange,
  onOpenChangeComplete,
  onPayloadChange,
  ...props
}: ComponentProps<typeof AlertDialogPrimitive>) {
  const { keyed, handlers } = useKeyedPopup(
    { onOpenChange, onOpenChangeComplete, onPayloadChange },
    { mountedOpen: props.open ?? props.defaultOpen ?? false },
  );
  return (
    <KeyedPopup value={keyed}>
      <AlertDialogPrimitive {...props} {...handlers} />
    </KeyedPopup>
  );
}

function AlertDialogBackdrop({
  className,
  ...props
}: ComponentProps<typeof AlertDialogBackdropPrimitive>) {
  const instant = useInstant();
  return (
    <AlertDialogBackdropPrimitive
      className={cn("fixed inset-0", className)}
      {...instant}
      {...props}
    />
  );
}

function AlertDialogContent<Payload = unknown>({
  className,
  ...props
}: ComponentProps<typeof AlertDialogContentPrimitive<Payload>>) {
  const instant = useInstant();
  return (
    <AlertDialogContentPrimitive<Payload>
      className={cn("fixed inset-0 m-auto h-fit outline-none", className)}
      {...instant}
      {...props}
    />
  );
}

function AlertDialogTitle(props: ComponentProps<typeof AlertDialogTitlePrimitive>) {
  return <AlertDialogTitlePrimitive {...props} />;
}

function AlertDialogDescription(props: ComponentProps<typeof AlertDialogDescriptionPrimitive>) {
  return <AlertDialogDescriptionPrimitive {...props} />;
}

function AlertDialogClose(props: ComponentProps<typeof AlertDialogClosePrimitive>) {
  return <AlertDialogClosePrimitive {...props} />;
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

function DrawerBackdrop({ className, ...props }: ComponentProps<typeof DrawerBackdropPrimitive>) {
  const instant = useInstant();
  return (
    <DrawerBackdropPrimitive className={cn("fixed inset-0", className)} {...instant} {...props} />
  );
}

function DrawerContent<Payload = unknown>(
  props: ComponentProps<typeof DrawerContentPrimitive<Payload>>,
) {
  const instant = useInstant();
  return <DrawerContentPrimitive<Payload> {...instant} {...props} />;
}

function DrawerTitle(props: ComponentProps<typeof DrawerTitlePrimitive>) {
  return <DrawerTitlePrimitive {...props} />;
}

function DrawerDescription(props: ComponentProps<typeof DrawerDescriptionPrimitive>) {
  return <DrawerDescriptionPrimitive {...props} />;
}

function DrawerClose(props: ComponentProps<typeof DrawerClosePrimitive>) {
  return <DrawerClosePrimitive {...props} />;
}

export {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
};
