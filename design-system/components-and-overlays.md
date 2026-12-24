# Components and overlays

## Component tiers & adoption

- **`src/components/ui/`** — Brand recipes (`cva` with decoupled `variant`, `size`, `motion` axes; `import { cn } from "cn";`). Baseline registry provenance is upstream shadcn (`base-nova` style via `components.json` and the `shadcn` CLI): adopt needed primitives directly into `src/components/ui/`, and open every adopted file with a provenance comment naming its upstream shadcn (`base-nova`) component and brand adaptations.
- **`src/components/patterns/`** — Reusable compositions shared by two or more surfaces.
- **Route-local (`src/app/...`)** — UI owned by a single route or workspace.

## Standing decisions (do not re-litigate)

- **Modals use native `<dialog>`** opened with `showModal()` and styled with `.portal-confirm-dialog` (or `.wgi-glass-sheet` for Add/Print/Appointment Type sheets). Do not adopt shadcn Dialog for modals. Focus lands inside synchronously on `showModal()` and returns to the trigger on close; scrim clicks do not close modals.
- **Route navigation uses `<nav>` + `aria-current`** (links that change the URL), not a Tabs widget.
- **Save feedback uses Sonner** (`Toaster` mounted once in portal layout); do not adopt Base UI Toast.
- **Popovers** (`ui/popover.tsx`) wrap Base UI Popover for the staff home's record card (`.wgi-record-card`) and filter editors; they scale from `var(--transform-origin)`.
- **Full-record sheet** (`FullRecordSheet`) is the one Base UI Dialog, running **non-modal** (`modal={false}`, `disablePointerDismissal`) beside the record card so both surfaces can stay open together.
- **Scroll regions** keep native scrollbars except the two staff-home `ScrollArea` surfaces that need keyboard focus and scroll listeners.
- **No chat widgets or carousels on the patient hero** (the practice's differentiator is a staffed human line).

## Local Claude Design bundle

Claude Design is optional and never gates implementation, review, or merge. Any future local Claude Design bundle inputs live outside `src/` and `package.json` `dependencies`. To regenerate the local untracked bundle (`ds-bundle/`), see [CONTRIBUTING.md](../CONTRIBUTING.md#shadcn-registry-procedure).
