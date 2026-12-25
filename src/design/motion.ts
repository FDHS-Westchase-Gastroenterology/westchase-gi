/* The motion registry, bound for motion.dev.

   Two engines, one registry. The `--motion-*` tokens in src/app/globals.css
   and the presets below are the same temperaments, so a surface may animate
   with CSS or with motion.dev — whichever fits the job — and never changes
   character crossing between them. Neither engine invents a curve or a
   duration; both read the registry.

   `arrive` matches --motion-spring: a ζ≈0.7 spring settled in 440ms —
   motion's `bounce` is 1 − ζ, so 0.3 reproduces the single 4.6% overshoot.
   `leave` matches --motion-exit: a strong ease-out at 160ms.
   `micro` matches --motion-micro-duration: 150ms for surfaces that tint.
   `fast`, `base` and `sheet` are --motion-standard over its three beats
   (140, 240, 420ms): the staff home's feedback, a surface moving, and the
   full-record sheet arriving.
   `crossfade` is the reduced-motion temperament: 120ms, opacity only. */

import type { Transition } from "motion/react";

const standard: [number, number, number, number] = [0.32, 0.72, 0, 1];

export const arrive: Transition = { type: "spring", duration: 0.44, bounce: 0.3 };
export const leave: Transition = { type: "tween", duration: 0.16, ease: [0.23, 1, 0.32, 1] };
export const micro: Transition = { type: "tween", duration: 0.15, ease: "easeOut" };
export const fast: Transition = { type: "tween", duration: 0.14, ease: standard };
export const base: Transition = { type: "tween", duration: 0.24, ease: standard };
export const sheet: Transition = { type: "tween", duration: 0.42, ease: standard };
export const crossfade: Transition = { type: "tween", duration: 0.12, ease: "linear" };

/** Apple's rubber-band resistance constant, shared by scroll wheels, sheet drag and panel drag. */
export const RUBBER_BAND_CONSTANT = 0.55;

/** Rubber-band displacement for an `overshoot` past a bound of size `dimension`. */
export function rubberband(overshoot: number, dimension: number): number {
  if (overshoot === 0 || dimension <= 0) return 0;
  return (
    (overshoot * dimension * RUBBER_BAND_CONSTANT) /
    (dimension + RUBBER_BAND_CONSTANT * Math.abs(overshoot))
  );
}
