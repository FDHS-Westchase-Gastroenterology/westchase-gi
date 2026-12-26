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
  MenuTrigger as MenuTriggerPrimitive,
} from "@ui-sdk/react/menu";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";

import { Check } from "@/design/icons";

import { KeyedPopup, useInstant, useKeyedPopup } from "./keyed-popup";

/*
 * A pull-down menu: a short list of choices opened from a button, such as
 * which provider the schedule's week shows (issue #345). The ui-sdk Menu in
 * the portal's paint, without the submenu and shortcut parts no product
 * surface uses yet. A menu holds commands and choices only; a
 * preview read beside its source is a popover.
 *
 * Paper: white with a 1px line edge, 12px corners and the popover shadow,
 * inset 6px, its rows 2px apart (W1b). Items are 8px-cornered rows of 14px
 * Lato in ink; the highlighted row (pointer or keyboard) wears the mint
 * band, and a checked or chosen row is set semibold with a navy check at
 * its end. An item's `tone` marks the one
 * command that confirms a choice made in the menu, such as Compare in the
 * week's compare picker: `primary` sets it in bold teal ink.
 *
 * A command that goes somewhere or fetches a file, such as a review
 * flyer's downloads (issue #357), renders its item as the link
 * (`render={<a … />}`). It wears the item's row and closes the menu when
 * chosen, like every other item.
 *
 * Motion is its own axis. `wgi` (default): the popover temperament — grows from the
 * trigger at scale(0.95) with opacity on the staff home's base beat and
 * leaves on the fast one, both on --motion-standard; `data-instant` (the
 * keyboard acted, keyed-popup) skips it. Reduced motion: the blanket reset
 * in globals.css, so it appears and leaves at once.
 */
const menuVariants = cva(
  [
    // Geometry: at least the trigger's width, scrolling if the window is short
    "flex max-h-(--available-height) min-w-(--anchor-width) flex-col gap-0.5 overflow-y-auto rounded-[12px] p-1.5",
    "outline-none",
    // Paper: white on a line edge with the popover shadow
    "border border-slate-200 bg-white text-ink shadow-popover",
  ],
  {
    variants: {
      motion: {
        wgi: [
          "origin-(--transform-origin) transition-[transform,opacity]",
          "duration-(--motion-base-duration) ease-(--motion-standard)",
          "data-starting-style:[transform:scale(0.95)] data-starting-style:opacity-0",
          "data-ending-style:[transform:scale(0.95)] data-ending-style:opacity-0",
          "data-ending-style:duration-(--motion-fast-duration)",
          "data-instant:duration-0",
        ],
        none: "",
      },
    },
    defaultVariants: {
      motion: "wgi",
    },
  },
);

const itemClasses = [
  "relative flex min-h-9 cursor-default items-center gap-2.5 rounded-[8px] py-1.5 pr-2.5 pl-2",
  "font-sans text-[0.875rem] leading-5 outline-none select-none",
  "data-highlighted:bg-mint-50",
  "data-disabled:pointer-events-none data-disabled:text-muted-ink",
  "[&_svg]:pointer-events-none [&_svg]:shrink-0",
];

function Menu({
  onOpenChange,
  onOpenChangeComplete,
  onPayloadChange,
  ...props
}: ComponentProps<typeof MenuPrimitive>) {
  const { keyed, handlers } = useKeyedPopup({
    onOpenChange,
    onOpenChangeComplete,
    onPayloadChange,
  });
  return (
    <KeyedPopup value={keyed}>
      <MenuPrimitive {...props} {...handlers} />
    </KeyedPopup>
  );
}

function MenuTrigger(props: ComponentProps<typeof MenuTriggerPrimitive>) {
  return <MenuTriggerPrimitive {...props} />;
}

function MenuContent({
  className,
  motion = "wgi",
  sideOffset = 6,
  ...props
}: ComponentProps<typeof MenuContentPrimitive> & VariantProps<typeof menuVariants>) {
  const instant = useInstant();
  return (
    <MenuContentPrimitive
      sideOffset={sideOffset}
      className={cn(menuVariants({ motion }), className)}
      {...instant}
      {...props}
    />
  );
}

function MenuGroup({ className, ...props }: ComponentProps<typeof MenuGroupPrimitive>) {
  return <MenuGroupPrimitive className={cn("flex flex-col gap-0.5", className)} {...props} />;
}

function MenuGroupLabel({ className, ...props }: ComponentProps<typeof MenuGroupLabelPrimitive>) {
  return (
    <MenuGroupLabelPrimitive
      className={cn("px-2.5 pt-1.5 pb-1 text-[0.75rem] leading-4 text-muted-ink", className)}
      {...props}
    />
  );
}

const menuItemVariants = cva(itemClasses, {
  variants: {
    tone: {
      default: "",
      primary: "font-bold text-teal-700",
    },
  },
  defaultVariants: {
    tone: "default",
  },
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

function MenuCheck() {
  return (
    <MenuItemIndicatorPrimitive className="absolute right-2.5 flex items-center text-navy-900">
      <Check className="size-3.5" />
    </MenuItemIndicatorPrimitive>
  );
}

function MenuCheckboxItem({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof MenuCheckboxItemPrimitive>, "children"> & {
  children?: ReactNode;
}) {
  return (
    <MenuCheckboxItemPrimitive
      className={cn(itemClasses, "pr-8 data-checked:font-semibold", className)}
      {...props}
    >
      {children}
      <MenuCheck />
    </MenuCheckboxItemPrimitive>
  );
}

function MenuRadioGroup<Value extends string = string>({
  className,
  ...props
}: ComponentProps<typeof MenuRadioGroupPrimitive<Value>>) {
  return (
    <MenuRadioGroupPrimitive<Value> className={cn("flex flex-col gap-0.5", className)} {...props} />
  );
}

function MenuRadioItem({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof MenuRadioItemPrimitive>, "children"> & { children?: ReactNode }) {
  return (
    <MenuRadioItemPrimitive
      className={cn(itemClasses, "pr-8 data-checked:font-semibold", className)}
      {...props}
    >
      {children}
      <MenuCheck />
    </MenuRadioItemPrimitive>
  );
}

function MenuSeparator({ className, ...props }: ComponentProps<typeof MenuSeparatorPrimitive>) {
  return (
    <MenuSeparatorPrimitive className={cn("h-px shrink-0 bg-slate-200", className)} {...props} />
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
