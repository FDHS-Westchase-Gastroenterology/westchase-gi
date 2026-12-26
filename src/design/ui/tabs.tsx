"use client";

import {
  TabsList as TabsListPrimitive,
  TabsPanel as TabsPanelPrimitive,
  Tabs as TabsPrimitive,
  TabsTab as TabsTabPrimitive,
} from "@ui-sdk/react/tabs";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Tabs: one panel of several shown at a time, chosen from a row of
 * labels above it.
 *
 * Paper is the segmented control's (ui/segmented-control.tsx `track`) so the
 * two read as one family: a bare slate-100 track with a 4px inset, holding
 * equal-width tabs; the chosen tab is a white, hairline-stroked pill, its ink
 * slate-950 at weight 600.
 *
 * No motion. Keyboard changes never animate, so the pill is painted on the
 * chosen tab itself rather than slid under it with TabsIndicator.
 */

function Tabs<T extends string>({ className, ...props }: ComponentProps<typeof TabsPrimitive<T>>) {
  return <TabsPrimitive<T> className={cn("flex min-h-0 flex-col gap-3", className)} {...props} />;
}

function TabsList({ className, ...props }: ComponentProps<typeof TabsListPrimitive>) {
  return (
    <TabsListPrimitive
      className={cn(
        "grid w-full auto-cols-fr grid-flow-col gap-0.5 rounded-[0.5rem] bg-slate-100 p-1",
        className,
      )}
      {...props}
    />
  );
}

function TabsTab({ className, ...props }: ComponentProps<typeof TabsTabPrimitive>) {
  return (
    <TabsTabPrimitive
      className={cn(
        // Geometry: fills its column, 32px tall inside the track
        "inline-flex min-h-8 min-w-0 cursor-pointer items-center justify-center rounded-[0.375rem] border border-transparent px-2",
        // Ink: slate-700 at rest, darker on hover
        "text-[0.8125rem] leading-none font-normal whitespace-nowrap text-slate-700 select-none",
        "hover:not-data-selected:text-slate-950",
        // Chosen: the white raised pill
        "data-selected:border-slate-200 data-selected:bg-white data-selected:font-semibold data-selected:text-slate-950 data-selected:shadow-[0_1px_2px_rgb(27_42_58/0.12)]",
        // Focus: the recipe teal ring
        "outline-none focus-visible:ring-2 focus-visible:ring-teal-ink",
        "data-disabled:cursor-default data-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function TabsPanel({ className, ...props }: ComponentProps<typeof TabsPanelPrimitive>) {
  return <TabsPanelPrimitive className={cn("min-h-0 flex-1 outline-none", className)} {...props} />;
}

export { Tabs, TabsList, TabsPanel, TabsTab };
