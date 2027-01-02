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

import { keyedPart, keyedRoot, useInstant } from "./keyed-popup";

/* The ui-sdk Dialog, Alert Dialog and Drawer: placement and `data-instant`
   on content and backdrop; paper, size and motion live in product CSS. */

const CENTERED = "fixed inset-0 m-auto h-fit outline-none";

const Dialog = keyedRoot(DialogPrimitive, { dialog: true });
const DialogBackdrop = keyedPart(DialogBackdropPrimitive, "fixed inset-0");

function DialogContent<Payload = unknown>({
  className,
  ...props
}: ComponentProps<typeof DialogContentPrimitive<Payload>>) {
  return (
    <DialogContentPrimitive<Payload>
      className={cn(CENTERED, className)}
      {...useInstant()}
      {...props}
    />
  );
}

const AlertDialog = keyedRoot(AlertDialogPrimitive, { dialog: true });
const AlertDialogBackdrop = keyedPart(AlertDialogBackdropPrimitive, "fixed inset-0");

function AlertDialogContent<Payload = unknown>({
  className,
  ...props
}: ComponentProps<typeof AlertDialogContentPrimitive<Payload>>) {
  return (
    <AlertDialogContentPrimitive<Payload>
      className={cn(CENTERED, className)}
      {...useInstant()}
      {...props}
    />
  );
}

const Drawer = keyedRoot(DrawerPrimitive, { dialog: true });

function DrawerContent<Payload = unknown>(
  props: ComponentProps<typeof DrawerContentPrimitive<Payload>>,
) {
  return <DrawerContentPrimitive<Payload> {...useInstant()} {...props} />;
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
