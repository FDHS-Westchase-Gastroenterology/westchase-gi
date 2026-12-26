"use client";

import {
  NavigationMenuContent as NavigationMenuContentPrimitive,
  NavigationMenuItem as NavigationMenuItemPrimitive,
  NavigationMenuLink as NavigationMenuLinkPrimitive,
  NavigationMenuList as NavigationMenuListPrimitive,
  NavigationMenu as NavigationMenuPrimitive,
  NavigationMenuTrigger as NavigationMenuTriggerPrimitive,
} from "@ui-sdk/react/navigation-menu";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { KeyedPopup, useInstant, useKeyedPopup } from "./keyed-popup";

/*
 * A site's links, some of them behind buttons that open a panel: the
 * patient website's header. The ui-sdk NavigationMenu, opened by a press
 * and never by a pointer passing over it. A list of commands is a menu.
 *
 * Each panel is a popup of its own under its trigger, white on the card
 * shadow; its width, inset and corners belong to the consumer. It grows
 * from its trigger like the popover and leaves on the fast beat. One the
 * keyboard opened, or one that takes over from its neighbor, is there at
 * once.
 */

function NavigationMenu({
  openOnHover = false,
  onValueChange,
  ...props
}: ComponentProps<typeof NavigationMenuPrimitive>) {
  const { keyed, handlers } = useKeyedPopup({});
  return (
    <KeyedPopup value={keyed}>
      <NavigationMenuPrimitive
        openOnHover={openOnHover}
        onValueChange={(value, details) => {
          onValueChange?.(value, details);
          handlers.onOpenChange(value !== null, details);
        }}
        onOpenChangeComplete={handlers.onOpenChangeComplete}
        {...props}
      />
    </KeyedPopup>
  );
}

function NavigationMenuList({
  className,
  ...props
}: ComponentProps<typeof NavigationMenuListPrimitive>) {
  return (
    <NavigationMenuListPrimitive className={cn("flex items-center gap-1", className)} {...props} />
  );
}

function NavigationMenuItem(props: ComponentProps<typeof NavigationMenuItemPrimitive>) {
  return <NavigationMenuItemPrimitive {...props} />;
}

function NavigationMenuTrigger(props: ComponentProps<typeof NavigationMenuTriggerPrimitive>) {
  return <NavigationMenuTriggerPrimitive {...props} />;
}

function NavigationMenuContent({
  className,
  align = "start",
  sideOffset = 8,
  ...props
}: ComponentProps<typeof NavigationMenuContentPrimitive>) {
  const instant = useInstant();
  return (
    <NavigationMenuContentPrimitive
      align={align}
      sideOffset={sideOffset}
      className={cn(
        // Paper: white on the card shadow, scrolling if the window is short
        "max-h-(--available-height) overflow-y-auto bg-white shadow-card outline-none",
        // Motion: the popover temperament
        "origin-(--transform-origin) transition-[transform,opacity]",
        "duration-(--motion-base-duration) ease-(--motion-standard)",
        "data-starting-style:[transform:scale(0.95)] data-starting-style:opacity-0",
        "data-ending-style:[transform:scale(0.95)] data-ending-style:opacity-0",
        "data-ending-style:duration-(--motion-fast-duration)",
        "motion-reduce:data-starting-style:[transform:none]",
        "motion-reduce:data-ending-style:[transform:none]",
        "data-instant:duration-0 data-motion:duration-0",
        className,
      )}
      {...instant}
      {...props}
    />
  );
}

function NavigationMenuLink(props: ComponentProps<typeof NavigationMenuLinkPrimitive>) {
  return <NavigationMenuLinkPrimitive {...props} />;
}

export {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
};
