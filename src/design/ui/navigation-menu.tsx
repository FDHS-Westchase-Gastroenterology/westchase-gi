"use client";

import {
  NavigationMenuContent as NavigationMenuContentPrimitive,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList as NavigationMenuListPrimitive,
  NavigationMenu as NavigationMenuPrimitive,
  NavigationMenuTrigger,
} from "@ui-sdk/react/navigation-menu";
import type { ComponentProps } from "react";

import { classed } from "./classed";
import { KeyedPopup, POPUP_MOTION, keyedPart, useKeyedPopup } from "./keyed-popup";

/* Click-opened site navigation menu with popover-temperament panels. */

function NavigationMenu({
  openOnHover = false,
  onValueChange,
  onOpenChangeComplete,
  ...props
}: ComponentProps<typeof NavigationMenuPrimitive>) {
  const { keyed, handlers } = useKeyedPopup({ onOpenChangeComplete });
  return (
    <KeyedPopup value={keyed}>
      <NavigationMenuPrimitive
        {...props}
        openOnHover={openOnHover}
        onValueChange={(value, details) => {
          onValueChange?.(value, details);
          handlers.onOpenChange(value !== null, details);
        }}
        onOpenChangeComplete={handlers.onOpenChangeComplete}
      />
    </KeyedPopup>
  );
}

const NavigationMenuList = classed(NavigationMenuListPrimitive, "flex items-center gap-1");

const NavigationMenuContent = keyedPart(
  NavigationMenuContentPrimitive,
  [
    "max-h-(--available-height) overflow-y-auto bg-white shadow-card outline-none",
    ...POPUP_MOTION,
    "data-motion:duration-0",
  ],
  { align: "start", sideOffset: 8 },
);

export {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
};
