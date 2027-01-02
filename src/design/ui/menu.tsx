"use client";

import {
  Menu as MenuPrimitive,
  MenuCheckboxItem as MenuCheckboxItemPrimitive,
  MenuContent as MenuContentPrimitive,
  MenuGroup as MenuGroupPrimitive,
  MenuGroupLabel as MenuGroupLabelPrimitive,
  MenuItem as MenuItemPrimitive,
  MenuItemIndicator as MenuItemIndicatorPrimitive,
  MenuRadioGroup as MenuRadioGroupPrimitive,
  MenuRadioItem as MenuRadioItemPrimitive,
  MenuSeparator as MenuSeparatorPrimitive,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";

import { Check } from "@/design/icons";

import { classed } from "./classed";
import { POPUP_MOTION, keyedRoot, useInstant } from "./keyed-popup";

/* Pull-down menu in the portal's paint with popover-temperament motion. */

const menuClasses = [
  "flex max-h-(--available-height) min-w-(--anchor-width) flex-col gap-0.5 overflow-y-auto rounded-[12px] p-1.5 outline-none",
  "border border-slate-200 bg-white text-ink shadow-popover",
  ...POPUP_MOTION,
];

const itemClasses = [
  "relative flex min-h-9 cursor-default items-center gap-2.5 rounded-[8px] py-1.5 pr-2.5 pl-2",
  "font-sans text-[0.875rem] leading-5 outline-none select-none",
  "data-highlighted:bg-mint-50",
  "data-disabled:pointer-events-none data-disabled:text-muted-ink",
  "[&_svg]:pointer-events-none [&_svg]:shrink-0",
];

const checkedItemClasses = [...itemClasses, "pr-8 data-checked:font-semibold"];

const Menu = keyedRoot(MenuPrimitive);
function MenuContent({
  className,
  sideOffset = 6,
  ...props
}: ComponentProps<typeof MenuContentPrimitive>) {
  return (
    <MenuContentPrimitive
      sideOffset={sideOffset}
      className={cn(menuClasses, className)}
      {...useInstant()}
      {...props}
    />
  );
}
const MenuGroup = classed(MenuGroupPrimitive, "flex flex-col gap-0.5");
const MenuGroupLabel = classed(
  MenuGroupLabelPrimitive,
  "px-2.5 pt-1.5 pb-1 text-[0.75rem] leading-4 text-muted-ink",
);
const MenuRadioGroup = classed(MenuRadioGroupPrimitive, "flex flex-col gap-0.5");
const MenuSeparator = classed(MenuSeparatorPrimitive, "h-px shrink-0 bg-slate-200");

const menuItemVariants = cva(itemClasses, {
  variants: { tone: { default: "", primary: "font-bold text-teal-700" } },
  defaultVariants: { tone: "default" },
});

function MenuItem({
  className,
  tone = "default",
  ...props
}: ComponentProps<typeof MenuItemPrimitive> & VariantProps<typeof menuItemVariants>) {
  return (
    <MenuItemPrimitive
      data-tone={tone}
      className={cn(menuItemVariants({ tone }), className)}
      {...props}
    />
  );
}

const checkMark = (
  <MenuItemIndicatorPrimitive className="absolute right-2.5 flex items-center text-navy-900">
    <Check className="size-3.5" />
  </MenuItemIndicatorPrimitive>
);

function MenuCheckboxItem({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof MenuCheckboxItemPrimitive>, "children"> & {
  children?: ReactNode;
}) {
  return (
    <MenuCheckboxItemPrimitive className={cn(checkedItemClasses, className)} {...props}>
      {children}
      {checkMark}
    </MenuCheckboxItemPrimitive>
  );
}

function MenuRadioItem({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof MenuRadioItemPrimitive>, "children"> & { children?: ReactNode }) {
  return (
    <MenuRadioItemPrimitive className={cn(checkedItemClasses, className)} {...props}>
      {children}
      {checkMark}
    </MenuRadioItemPrimitive>
  );
}

export {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
};
