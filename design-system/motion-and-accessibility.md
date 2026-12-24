# Motion and accessibility

## Motion registry

Two engines read one registry—never inline a cubic-bezier, duration, or hand-tuned spring:

- **CSS (`src/app/globals.css` `@theme`):** `--motion-spring` / `--motion-spring-duration` (arriving surfaces), `--motion-exit` / `--motion-exit-duration` (leaving surfaces), `--motion-micro-duration` (tints/presses), `--motion-standard` + `--motion-fast-duration` / `--motion-base-duration` / `--motion-sheet-duration` (staff home), and `--ease-out-quint` / `--ease-out-quart` (patient site). Portal aliases live on `.portal-scope` (`--pm-*`, `--btn-*`).
- **JavaScript (`src/lib/motion.ts`):** `arrive`, `leave`, `micro`, `fast`, `base`, `sheet`, `crossfade`, and `transitionFor(kind, reducedMotion)` for `motion/react` (animate `transform` and `opacity` strings, not `x`/`y`).

## Motion rules

- **Decoupled axis:** Component motion lives on the `motion` axis of its `ui/` recipe, never in the base class string.
- **Enter/exit mechanisms:** Prefer `@starting-style` + `transition-behavior: allow-discrete` and Base UI `[data-starting-style]` / `[data-ending-style]`. Entrances start around `scale(0.95–0.97)` with opacity, never `scale(0)`; exits are faster than entrances.
- **Keyboard-initiated actions are instant:** Set `data-instant` on dialogs/popovers/sheets when opened or closed from the keyboard (`event.detail === 0`, `onKeyDownCapture`, `onCancel`). High-frequency list/filter actions do not animate.
- **Press feedback:** Pressable controls keep an `:active` state (`scale(0.98)` on small controls; deeper tint on wide bars).
- **Reduced motion:** `@layer base` in `globals.css` resets animations/transitions to `0.001ms !important`. Authored reduced-motion temperaments (e.g., 120ms opacity cross-fades) must opt out right beside that reset in `globals.css` (in JS, use `transitionFor` → `crossfade`).

## Accessibility floors (WCAG 2.1 AA)

- **Contrast & meaning:** Text and meaningful marks clear 4.5:1; color never carries status alone (stamps/badges pair color with text).
- **Targets:** Pressable controls are at least 44px tall (including dismiss buttons).
- **Focus & announcements:** Visible `:focus-visible` outlines; overlays return focus to their trigger; async form outcomes (success, error, unknown) move focus to the result or announce via status/alert roles.
- **Multilingual & RTL:** Patient-site routes serve `en`, `es`, `vi`, `ko`, and `ar` with valid `lang`, `hreflang`, and `dir="rtl"` for Arabic.
