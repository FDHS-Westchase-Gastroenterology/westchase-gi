# Contributing — Westchase GI

Setup, verification, adding a ui-sdk component, and shipping to production.
For system architecture and module owners, see [ARCHITECTURE.md](ARCHITECTURE.md); for hard agent rules,
[AGENTS.md](AGENTS.md).

## Setup

```bash
npm ci
npm run hooks:install        # sets core.hooksPath to .githooks
npm run dev                  # :3000; needs no environment variables
```

- Node version is pinned in `.nvmrc` (not `engines.node`, so Vercel Project Settings controls Production Node).
- `.next-e2e` is the only alternate build directory (an unignored build dir enters Tailwind's source scan). Always install `node_modules` per worktree via `npm ci`—never symlink or copy `node_modules` between worktrees.

## Verification

### Standing gates (no credentials required)

One command runs every credential-free check from the CI `quality` and `react-doctor` jobs:

```bash
npm run gates
```

It runs these in parallel, then `npm run build`, and reports every failure in one pass: `local-only:check`, `local-only:verify`, `docs:check`, the workflow-script tests (`.github/scripts/*.test.cjs`), `oxlint --deny-warnings`, `oxfmt --check`, the review-flyer check, `test:unit` (no skips; the tests of `scripts/` report as their own check), and `react-doctor` (100). React Doctor and oxlint each need more than 1 GB, so they take turns. Add a check to `scripts/gates.mjs` and `.github/workflows/ci.yml` together.

CI also scans the repository and the container image for secrets with Trivy, using `.github/trivy-secret.yaml`, then checks the scan against planted keys (`.github/scripts/check-trivy-secret-canary.cjs`). Add a key format to both files together. `local-only:check` rejects any tracked `.env.local` file or `secrets` directory. `package-lock.json` pins the React Doctor version for both.

The build does not run when the checkout differs from its trunk only in `docs/`, `.github/` and root Markdown files (`scripts/build-scope.mjs`). The output says so, CI still builds the pull request, and `npm run gates -- --build` builds locally.

A check does not run again while everything it reads is identical to a run it passed, in any worktree of this clone; its line then says `unchanged since it passed`. Only passes are remembered, in `gate-passes/` inside the shared git directory. The records cover the files git tracks or would add, the `.env` files, the installed package versions, Node, and the relevant environment variables (`scripts/gate-passes.mjs`). They cannot see a hand edit inside `node_modules`. `npm run gates -- --fresh` runs everything.

- **React Doctor caveat:** Local scans include untracked `.next/` and `.next-e2e/` build output; findings under build dirs or `node_modules` are local noise—never edit generated files. The required score is **100** on a clean checkout.
- **Honesty rule:** Explicitly report what did not run. Never imply a pass for unrun checks.

### Shared machine

Several agents often work on one 8 GB Mac, where a cold build alone peaks at about 2.5 GB. Two heavy commands at once swap, slow each other down, and have been killed by macOS.

- **One heavy command at a time.** `npm run gates` waits for its turn by itself and prints `solo: waiting for <worktree>` while it does. Run any other heavy command (`next build`, `tsc`, a full test run, `ui:reference`) through the same turn: `npm run solo -- npx next build`. Never start heavy commands in parallel, including with `xargs -P` or from subagents.
- **Don't repeat what `gates` covers.** It already includes the unit tests, linters, React Doctor and the build. While iterating, run only the check or test file you are changing, then `gates` once before the PR.
- **Reuse a worktree for a series of small PRs.** A new one pays for `npm ci` and a cold build, which costs about three times the CPU of a warm one.
- **Use the pinned tools** (`npm run doctor`, `npm run lint`), not `npx <tool>@latest`.

### By change type

| Change | Read first | Additional checks |
| --- | --- | --- |
| Patient copy / locales | [ARCHITECTURE.md](ARCHITECTURE.md#localized-patient-reads) | `npm run build` (enforces 5-locale dictionary parity) |
| A new folder, or a new import between layers | [ARCHITECTURE.md](ARCHITECTURE.md#which-layer-may-import-which) | `npm run lint` |
| UI-visible change | [ui-reference/README.md](ui-reference/README.md) | Generate local `ui-reference/` PNGs on demand when comparing surfaces; attach before/after screenshot or short clip in PR |
| CI / dependency automation | `.github/workflows/` & `.github/scripts/` | `node --test .github/scripts/*.test.cjs` |

## Adding a component from ui-sdk

`AGENTS.md` owns the rule; this is how. The ui-sdk supplies behavior (keyboard, focus, dismissal, ARIA) and no paint. `@ui-sdk/core` and `@ui-sdk/react` are pinned to one exact version and move together.

1. **Look in `src/design/ui/` first.** Then read the component's page in `node_modules/@ui-sdk/react/docs/components/` (`docs/llms.txt` is the index). The installed docs and `.d.ts` files are the API; never guess a part or prop name.
2. **Wrap it in `src/design/ui/`** under the ui-sdk's own part names, with the recipe in the `className` and `import { cn } from "cn";`. Screens import the wrapper. Only the `toast`, `shortcuts`, `overlays`, and `preferences` entries are imported outside `src/design/`; `npm run lint` enforces this.
3. **Style from state.** Use `data-*` attributes and the CSS variables the page lists. Enter and exit moves go on `data-starting-style` and `data-ending-style`, on the `--motion-*` tokens; a popup the keyboard opened wears `data-instant` and doesn't move (`keyed-popup.ts`). Never import `@ui-sdk/core/web.css`.
4. **Remember where a popup lives.** It renders in place, in the browser's top layer: `z-index` and an ancestor's `overflow` don't touch it, but inherited styles and parent selectors such as `space-y-*` do.
5. **Name every control.** Inside a `Field`, the label, hint, and error wire themselves; write no `htmlFor`, `aria-describedby`, or `aria-invalid` by hand.
6. **When the ui-sdk has no such component,** define a primitive on `@ui-sdk/core`'s behaviors. `zoom-view.ts` is the example.

Colors resolve through the token bridge at the end of `src/app/globals.css`, which maps every semantic token to a brand `--color-*` token. Add no color literals there, and re-declare no `--radius-*` or font token: the brand `@theme` block owns them. `--color-muted` is a surface tint; secondary ink is `--color-muted-ink`.

## Commits, PRs, and merging

- **Commits:** Imperative `type(scope): summary` with a brief why-focused body.
- **PRs:** Fill out `.github/PULL_REQUEST_TEMPLATE.md` honestly (paste evidence, note N/A explicitly, include before/after screenshot or short clip for meaningful UI/workflow changes using fictional data only).
- **Merging:** `main` is protected and deploys Production. Verify active GitHub branch protection (`quality`, `react-doctor`, `Vercel`) and resolved conversations on the exact head. Never request a protection bypass for normal changes.
- **Dependabot automation:** `.github/workflows/dependabot-automerge.yml` stays disabled unless repository variable `DEPENDABOT_AUTO_MERGE=on` is set. Controller policy and tests live in `.github/scripts/dependency-automation.{cjs,test.cjs}`; never use `pull_request_target`. Production deployment verification is standalone in `.github/workflows/production-verification.yml` and `.github/scripts/production-verification.{cjs,test.cjs}`.

## Shipping to production

1. Merge to `main` → required checks → Vercel Production deploy → exact-commit `Production Verification` workflow.
2. **Adding a patient PDF:** Drop the file in `public/documents/` and set `file` in `src/site/content/documents.ts`; never link a missing path.
3. **Turning on the clinic's online forms:** [docs/hushforms-blueprint.md](docs/hushforms-blueprint.md) lists what the clinic verifies first and where the links go.
4. **Incident basics:** The site is static, so an outage is a hosting or DNS problem (check Vercel status, then the last deployment). Online forms, the patient portal, and healow are the clinic's own accounts; report trouble there to the clinic. Secret leak → rotate immediately and then confirm the Trivy secret scans in CI `quality` and `container-image` pass on the fix. They read the current tree and image, not git history, so a key that was ever pushed stays compromised.
