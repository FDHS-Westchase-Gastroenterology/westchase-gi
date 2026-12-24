---
paths:
  - "src/app/**"
  - "src/components/**"
  - "src/lib/motion.ts"
---

# UI, components, and motion

Read [DESIGN.md](../../DESIGN.md) before placing UI code. Global skills under `~/.claude/skills/` carry the method; this repo's tokens and code own every value.

- **Tokens & motion registry:** Curves and durations live in `src/app/globals.css` (`--motion-*`) and `src/lib/motion.ts` (`arrive`, `leave`, `micro`, `fast`, `base`, `sheet`, `crossfade`, `transitionFor`). Never inline a bezier, duration, or hand-tuned spring.
- **Component rules:** Use `import { cn } from "cn";`. Compose from `src/components/ui/` and `src/components/patterns/`; adopt missing primitives from shadcn (`base-nova`, Base UI) into `ui/` with provenance. Run the `globals.css` reconciliation checklist in [CONTRIBUTING.md](../../CONTRIBUTING.md#shadcn-registry-procedure) after any shadcn CLI command that touches CSS.
- **Mechanisms:** Use `@starting-style` + `transition-behavior: allow-discrete` and Base UI `[data-starting-style]` / `[data-ending-style]` / `[data-instant]` (keyboard-opened overlays are instant). Popovers scale from `var(--transform-origin)`; modals stay native `<dialog>` (`.portal-confirm-dialog`). With `motion/react`, animate `transform` and `opacity` strings. Reduced-motion opt-outs live next to the `@layer base` reset in `globals.css`.
- **Skills (invoke when triggered):**
  - `shadcn` before adding/adapting components or running shadcn CLI.
  - `apple-design` before authoring/changing sheets, drawers, drag/swipe gestures, or overlay enter/exit physics.
  - `review-animations` for newly authored or complex motion (sheets, popovers, springs, gestures—not trivial hover/press tints). Report findings in a `Before | After | Why` markdown table and note reduced-motion behavior.
- **Physical devices:** Touch gestures (drawers, swipes) cannot be verified in desktop browsers or simulators; call out the need for a physical-device pass when shipping one.
