# Tokens and styling

All design values originate in `src/app/globals.css`. Read that file directly for current hex/OKLCH values and token names.

## Token hierarchy

1. **Brand `@theme`** (top of `globals.css`) — owns `--color-*` hues/ramps, `--font-display`, `--font-body`, `--radius-*`, `--shadow-*`, `--ease-*`, `--motion-*`, `--z-*`, `--step-*`. Hands-off for agents and shadcn CLI.
2. **Scopes** — re-tune the brand for a surface without overriding brand tokens:
   - Patient site: root (`src/app/[locale]/layout.tsx`), Trocchi + Lato, fluid `--step-*`.
   - Staff portal: `.portal-scope` (`src/app/admin/layout.tsx`), Lato only, closed `--pt-*` / `--ps-*` scales, `--pm-*` motion aliases, `--btn-*` knobs.
   - Staff home: `.wgi-home`, `.wgi-record-card`, `.wgi-sheet` (`home.css`) for `--wgi-*` tokens.
   - Locale font swaps: `:lang(vi)`, `:lang(ko)`, `:lang(ar)` (unlayered).
3. **Semantic bridge** (bottom of `globals.css`) — `@theme inline` and `:root`/`.dark` map shadcn semantic tokens (`--background`, `--primary`, `--muted`, etc.) onto brand `--color-*` tokens. Dark mode is not a shipped surface (dark `--destructive` is the one allowed OKLCH literal).

## Styling rules and gotchas

- **Shared `--color-*` collision:** Both shadcn and the brand declare `--color-*`, and the later `@theme` block wins. `--color-muted` is shadcn's surface tint; the brand's secondary text ink is `--color-muted-ink` (or semantic `text-muted-foreground`). Always check semantic utilities when adopting a stock component.
- **Tailwind v4 arbitrary hints:** `.portal-scope` steps (`--pt-*`, `--ps-*`) have no generated utilities—write `text-[length:var(--pt-sm)]` and `gap-[var(--ps-4)]`. Without `length:`, `text-[var(--pt-sm)]` compiles to `color`.
- **Radius gap:** Use the three brand radii (`--radius-sm` 0.375rem, `--radius` 0.625rem, `--radius-lg` 0.875rem). Do not let shadcn `@theme inline` re-declare `--radius-*`.
- **Display P3:** `@media (color-gamut: p3)` blocks in `globals.css`, `portal-workbench.css`, and `home.css` mirror sRGB brand tokens as `color(display-p3 …)` so P3 displays match Figma; update them if a brand color changes.
- **Styling split:** Use tokens → `src/components/ui/` `cva` recipes (`import { cn } from "cn";`) → call-site layout utilities → scoped CSS (`portal-workbench.css`, `home.css`) only for print, `::backdrop`, `@starting-style`, or primitive state attributes.
