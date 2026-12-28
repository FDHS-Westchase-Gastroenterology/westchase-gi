"use client";

import {
  AlertDialog as AlertDialogPrimitive,
  AlertDialogBackdrop as AlertDialogBackdropPrimitive,
  AlertDialogClose,
  AlertDialogContent as AlertDialogContentPrimitive,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import {
  Dialog as DialogPrimitive,
  DialogBackdrop as DialogBackdropPrimitive,
  DialogClose,
  DialogContent as DialogContentPrimitive,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import {
  Drawer as DrawerPrimitive,
  DrawerClose,
  DrawerContent as DrawerContentPrimitive,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { useInstant } from "./keyed-popup";
import { KeyedRoot } from "./keyed-root";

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

function Dialog(props: ComponentProps<typeof DialogPrimitive>) {
  return <KeyedRoot root={DialogPrimitive} dialog props={props} />;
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

function AlertDialog(props: ComponentProps<typeof AlertDialogPrimitive>) {
  return <KeyedRoot root={AlertDialogPrimitive} dialog props={props} />;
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

function Drawer(props: ComponentProps<typeof DrawerPrimitive>) {
  return <KeyedRoot root={DrawerPrimitive} dialog props={props} />;
}

function DrawerContent<Payload = unknown>(
  props: ComponentProps<typeof DrawerContentPrimitive<Payload>>,
) {
  const instant = useInstant();
  return <DrawerContentPrimitive<Payload> {...instant} {...props} />;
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
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
};
