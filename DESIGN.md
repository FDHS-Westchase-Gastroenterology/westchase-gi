# Design

Design system and product constraints for Westchase GI's two products: the five-language patient
site (`/{en,es,vi,ko,ar}/**`) and the English-only staff portal (`/admin/**`).

## Product constraints

- **Patient site (brand register):** Calm, credentialed, human—staffed call/text line `(813) 564-0315`, never bots, pop-ups, autoplay, or fake placeholders. All five locales (`en`, `es`, `vi`, `ko`, `ar`, Arabic RTL) are first-class. Provider credentials are verbatim (`src/lib/patient-site/providers.ts`); missing PDFs render honest fallbacks (`src/lib/patient-site/documents.ts`). Telemetry is aggregate and PHI-free.
- **Staff portal (product register):** Four destinations—Home (today's call queue & outcomes), Schedule (month/week/day), Settings (admin configuration), and Help. Shared queue (no "my tasks"); paper handoff is a snapshot output, never workflow state; staff-facing identity shows display names, not email addresses; notifications and logs stay PHI-free.

## Reference guides

- [Tokens & styling](design-system/tokens-and-styling.md) — brand `@theme`, `.portal-scope`, semantic bridge collisions, `globals.css` structure.
- [Components & overlays](design-system/components-and-overlays.md) — tiers, shadcn adoption, standing exceptions (native `<dialog>`, `<nav>`, Sonner, non-modal sheet), bundle pipeline.
- [Motion & accessibility](design-system/motion-and-accessibility.md) — motion registry (`globals.css` + `src/lib/motion.ts`), keyboard-instant rule, reduced motion, WCAG 2.1 AA floors.

## Where does this belong?

| You are adding… | Put it in |
| --- | --- |
| A brand color, radius, shadow, font, curve, or duration | Brand `@theme` in `src/app/globals.css` (only Jason moves brand anchors) |
| A portal type or spacing step | `.portal-scope` (`--pt-*`, `--ps-*`) in `src/app/globals.css` |
| Brand mapping for a shadcn semantic token | Semantic bridge at the bottom of `src/app/globals.css` (map to `--color-*`, never literals) |
| A reusable component or variant | `src/components/ui/` (`cva` recipe, decoupled `variant`/`size`/`motion` axes) |
| A composition shared by 2+ surfaces | `src/components/patterns/` |
| Single-route UI | Beside that route under `src/app/` |
| Layout around an instance | `className` at the call site (layout only, not the component's paint) |
| Registry reference / bundle input | `src/components/stock/` (do not import in new product code) |
| Durable state or server rules | `src/lib/portal/` and Server Actions ([ARCHITECTURE.md](ARCHITECTURE.md)) |

## Brand anchors & floors

Only Jason changes the practice's brand anchors: the four hues (navy, teal, amber, mint), Trocchi
(patient display) + Lato (everything else), radii (`--radius-sm`, `--radius`, `--radius-lg`),
shadows, and the motion registry in `src/app/globals.css`. Run the reconciliation checklist in
[CONTRIBUTING.md](CONTRIBUTING.md#shadcn-registry-procedure) after any shadcn CLI command that
touches CSS.

Non-negotiable floors for both products:
- **WCAG 2.1 AA:** ≥ 4.5:1 contrast, visible focus states, color never carries meaning alone.
- **Targets:** ≥ 44px minimum height for pressable controls (`Button` default size).
- **Focus & overlays:** Overlays return focus to their trigger; failed submits move focus to the error.
- **Reduced motion:** Every animation has a reduced-motion behavior; nothing autoplays.
- **Platform semantics first:** Native `<dialog>` for modals, native `<select>` and `<input type="date">` where practical, `<nav>` + `aria-current` for route navigation.
