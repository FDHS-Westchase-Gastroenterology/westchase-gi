"use client";

import { Switch as SwitchPrimitive, SwitchThumb } from "@ui-sdk/react/switch";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Switch for a setting that applies the moment it changes (HIG
 * Toggles: one on/off state, labeled by the row it sits in, and its states
 * differ by more than color, because the thumb travels to the other end).
 *
 * A 40×24 track with a 20px thumb, level with the 13px label beside it: the
 * steel-blue teal when on, the line-3 control boundary when off (≥3:1 on
 * white), a white thumb with a hairline shadow, and the teal-ink focus ring.
 *
 * Motion runs the track's paint and the thumb's travel on the micro beat; a
 * quick second toggle retargets from where the thumb is.
 */
const switchClasses = [
  // Geometry: 40×24 track, a wider invisible hit area
  "peer group/switch relative inline-flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 after:absolute after:-inset-x-2 after:-inset-y-2",
  // Paint: line-3 off, teal on
  "outline-none data-unchecked:bg-[var(--color-line-3)] data-checked:bg-[var(--color-teal)]",
  // Focus
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-teal-ink)]",
  // Disabled
  "data-disabled:cursor-not-allowed data-disabled:opacity-50",
  // Motion
  "transition-[background-color] duration-[var(--motion-micro-duration)] ease-[var(--motion-exit)]",
];

const thumbClasses = [
  "pointer-events-none block size-5 rounded-full bg-white shadow-[0_1px_2px_rgb(16_20_58/0.24)]",
  "data-unchecked:translate-x-0 data-checked:translate-x-4",
  // Motion
  "transition-transform duration-[var(--motion-micro-duration)] ease-[var(--motion-exit)]",
];

function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive>) {
  return (
    <SwitchPrimitive className={cn(switchClasses, className)} {...props}>
      <SwitchThumb className={cn(thumbClasses)} />
    </SwitchPrimitive>
  );
}

export { Switch };
