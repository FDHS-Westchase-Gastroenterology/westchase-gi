# AGENTS.md — Westchase GI

Hard rules, environment facts, and pointers to the single owner of each topic. These rules outrank vendored skills and generic framework advice.

## Non-negotiables

- **Fictional data only outside Production.** Never target Production, never use real patient or staff data, and never record or submit the sign-in form. Never weaken RLS, server-side authorization, intake validation, or PHI-free notifications/logs ([ARCHITECTURE.md](ARCHITECTURE.md#trust-boundaries)).
- **End-to-end ownership.** The agent that picks up a task finishes all of it (server, DB, UI, tests, verification) without deferring work to another harness. Subagents in your own harness are fine; name an explicit model/effort and verify their output. Enforcement stays on the server; UI reflects it.
- **Design system and ui-sdk.** Reuse `src/design/ui/` and, on the patient website, `src/site/components/patterns/`. A missing component comes from `@ui-sdk/react`, wrapped in `ui/` with the WGI recipe; a missing behavior is built on `@ui-sdk/core`. Never hand-write a role, focus trap, or keyboard pattern the ui-sdk ships, and never import `@ui-sdk/react/<component>` outside `src/design/`. The brand `@theme` palette in `src/app/globals.css` is never overwritten ([CONTRIBUTING.md](CONTRIBUTING.md#adding-a-component-from-ui-sdk)).
- **Layers.** Code under `src/` imports one way: `app` → `site` or `portal/screens` → `portal/parts` → `domains` → `platform`, with `design` for any interface. Only `domains/*/server/` and `platform/session/` reach the database. Keep code in the layer that owns it ([ARCHITECTURE.md](ARCHITECTURE.md#which-layer-may-import-which)).
- **Gates and release honesty.** Before opening a PR or merging, run `npm run gates`: every credential-free CI check in one pass. Database tests (`npm run test:db`) run in `supabase-integration`. Distinguish code merged, code deployed, and operational; list every unverified external dependency or post-deploy check.

## Where rules live (one owner per topic)

| Topic | Owner |
| --- | --- |
| System map, layers and what each may import, module owners, trust boundaries, change-type → files | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Setup, verification, Preview DB rules, demo data, adding a ui-sdk component, shipping | [CONTRIBUTING.md](CONTRIBUTING.md) |
| AWS account (`wgi` profile, holds all envs), BAA, regions, `aws login`, HIPAA services, INIT-1 | [AWS.md](AWS.md) |
| Visual baseline captures (patient site + staff portal) | [ui-reference/README.md](ui-reference/README.md) |
| User-facing overview and custody split | [README.md](README.md) |

## UI, visual evidence, and motion

- **UI-visible changes:** Include before/after screenshot(s) (or a short clip for multi-step workflows) in the PR using fictional identity on a local or Preview origin—never Production, never real patient/staff data, never the sign-in form. Generate local `ui-reference/` baseline PNGs on demand (`npm run ui:reference` / `npm run ui:reference:portal`) instead of committing them to Git.
- **Motion:** Read curves and durations from `src/app/globals.css` (`--motion-*`) and `src/design/motion.ts`; never invent inline values. Run `review-animations` for newly authored or complex motion (sheets, popovers, springs, gestures), not trivial hover/press tints.

## Database, branches, and PRs

- **Supabase Preview DB:** Child branches inherit their integration branch's Preview database; do not provision a separate DB for a child PR. Coordinate migrations, fixture resets (`npm run demo:data`), and destructive runs so they never overlap on a shared Preview DB. Production promotion and scheduler activation require explicit owner approval.
- **Branch protection:** Verify actual GitHub protection before merging (`quality`, `react-doctor`, `Vercel`, `supabase-integration`, plus `container-image` on the portal integration branch) and resolved conversations. A skipped integration check is not a pass; never bypass protection.
- **GitHub Issues:** Use `gh` and the existing labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `backlog`, `wontfix`).
- **Demo data:** Fictional patients (`@mock.com`, `555-01xx`) and real staff from `src/domains/practice/providers.ts`; enforced by `npm run demo:data -- check`. Migrations that add portal-visible tables/columns must update `scripts/demo-data/`.

## Agent environment

- **Pre-installed CLIs:** `aws`, `terraform`, `gh`, `psql` (17), `java` (OpenJDK 21), `uv`, `supabase`, `vercel`. Docker is not installed; do not install it.
- **MCP servers are opt-in:** Every session starts every server in `.mcp.json`, so the repo ships none. Add one only for the session's own work, in local scope: `claude mcp add -s local terraform -- terraform-mcp-server stdio`, or `claude mcp add -s local playwright -- npx -y @playwright/mcp@0.0.83 --browser chrome --headless --isolated --output-dir screenshots/playwright-mcp`. It loads in the next session. Remove it afterwards with `claude mcp remove -s local <name>`.
- **AWS / MCP fallbacks:** Claude sessions inherit `AWS_PROFILE=wgi` and `JAVA_HOME`; other harnesses pass `--profile wgi` to `aws`. If an MCP server needs auth, use its CLI fallback (`aws --profile wgi`, `gh`, `supabase`, `vercel`, `npx playwright`) and note it once in your final report.
- **Shared machine:** One heavy command at a time. `npm run gates` takes a turn by itself; run other builds, type checks and full test runs as `npm run solo -- <command>` ([CONTRIBUTING.md](CONTRIBUTING.md#shared-machine)).
- **Destructive ops:** This repo has no in-repo PreToolUse hook (`.claude/` was removed). Always get explicit owner approval before destroying infrastructure, modifying Terraform state, deleting AWS/Supabase/Vercel/GitHub resources or database objects, or rewriting remote branches. Never force-push or delete `main`, and never retrieve secret values with `secretsmanager get-secret-value` or `batch-get-secret-value` (see [AWS.md](AWS.md#agent-rules)).
- **Skills:** Installed globally under `~/.claude/skills/` (symlinked to `~/.agents/skills/`). Do not install skills inside this repo. Use `wgi-supabase-branching`, `supabase`, and `supabase-postgres-best-practices` for DB/Auth/RLS work.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
