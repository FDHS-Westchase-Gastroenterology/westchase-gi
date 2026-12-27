import { cva } from "class-variance-authority";

/*
 * The Button recipe, server-safe.
 * Lives apart from button.tsx so zero-JS surfaces (patient-site anchor
 * CTAs) can wear the recipe through className without importing the
 * client component.
 *
 * Two axes, decoupled on purpose:
 * - `variant` is color and surface only. Navy is the primary ink, amber
 *   the warm call to action, outline the quiet secondary, ghost-light
 *   the on-navy ghost.
 * - `size` is geometry. `default` and `lg` hold the 44px minimum target;
 *   `sm` renders 36px, an open decision.
 *
 * The motion is the authored .btn physics every button wears: a 200ms quint
 * journey, the -2px hover lift and an instant 0.98 press. It resolves
 * through --btn-* variables, so a scope can assign its own temperament
 * without fighting the utility cascade.
 *
 * Long class strings are arrays, one line per job, so each line can be
 * read (and commented) on its own; cva joins them back into one string.
 */
export const buttonVariants = cva(
  [
    // Layout: how the button and its contents sit
    "group/button inline-flex shrink-0 cursor-pointer items-center justify-center",
    // Shape: brand radius (knob-overridable) and surface plumbing
    "rounded-[var(--btn-radius,var(--radius))] border border-transparent bg-clip-padding",
    // Typography: the committed button type step
    "text-[0.98rem] leading-none font-bold whitespace-nowrap",
    // Interaction plumbing: no native outline, no text selection
    "outline-none select-none",
    // Focus: the keyboard ring
    "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
    // Disabled state
    "disabled:pointer-events-none disabled:opacity-50",
    // Invalid state
    "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
    // Icons: inherit no pointer events, hold size unless sized explicitly
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    /* Journey: paint and travel by name — never `all`. Box-shadow is
       deliberately not listed: the keyboard focus ring must land instantly
       (a Tab press repeats all day and never animates), and the hover
       shadows snap with it. */
    "transition-[background-color,border-color,color,translate,scale] duration-[var(--btn-duration,200ms)] ease-[var(--btn-ease,var(--ease-out-quint))]",
    /* Physics: the hover lift and the knob-driven press. Down arrives
       instantly (easing into a press is the lag it looks like); release
       rides the journey above. 0.98 is the default press so touch — which
       never sees the hover-gated lift — still gets an answer. */
    "hover:translate-y-[var(--btn-lift,-2px)] active:translate-y-0 active:scale-[var(--btn-active-scale,0.98)] active:duration-0",
    // Reduced motion: travel flattens, paint feedback stays
    "motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100 motion-reduce:transition-[background-color,border-color,color]",
  ],
  {
    variants: {
      variant: {
        /* Navy primary: a Button without a variant prop. */
        default: [
          // Resting paint
          "bg-primary text-primary-foreground",
          // Hovered paint
          "hover:bg-navy-2 hover:shadow-[var(--btn-hover-shadow,var(--shadow-soft))]",
        ],
        /* Warm CTA: the heroes, Header, Footer, TextBand and the review hub. */
        amber: [
          // Resting paint
          "bg-amber text-navy-2",
          // Hovered paint: amber warms toward white
          "hover:bg-[color-mix(in_oklch,var(--color-amber)_90%,white)] hover:shadow-[var(--btn-hover-shadow,var(--shadow-soft))]",
        ],
        /* Quiet secondary: back-links, not-found, the drawer and the review hub. */
        outline: [
          // Resting paint: transparent, inked, inset hairline
          "bg-transparent text-ink shadow-[inset_0_0_0_1.5px_var(--color-line-2)]",
          // Hovered paint: navy tint, hairline darkens to navy
          "hover:bg-[color-mix(in_oklch,var(--color-navy)_5%,transparent)] hover:shadow-[inset_0_0_0_1.5px_var(--color-navy)]",
        ],
        /* On-navy ghost: the dark hero bands, Footer and TextBand. */
        "ghost-light": [
          // Resting paint: translucent white on the dark band
          "bg-white/[0.12] text-on-dark shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.34)]",
          // Hovered paint
          "hover:bg-white/20",
        ],
      },
      size: {
        default: [
          // Geometry: 44px minimum target, knob-overridable padding
          "min-h-11 gap-2 px-[var(--btn-px,1.5rem)] py-[var(--btn-py,0.75rem)]",
          // Icon-aware padding: tighter on the icon side
          "has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        ],
        sm: [
          // Geometry: smaller step, still a comfortable target
          "min-h-9 gap-1.5 px-4 py-2 text-[0.9rem]",
          // Icon-aware padding and a smaller default icon
          "has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3 [&_svg:not([class*='size-'])]:size-3.5",
        ],
        lg: [
          // Geometry: the hero step
          "min-h-13 gap-2 px-8 py-4 text-[1.02rem]",
          // Icon-aware padding
          "has-data-[icon=inline-end]:pr-6 has-data-[icon=inline-start]:pl-6",
        ],
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);
