# Contributing — Westchase GI

System map: [ARCHITECTURE.md](ARCHITECTURE.md). Custody & overview: [README.md](README.md).

## Setup

```bash
npm ci                        # per worktree; never symlink or copy node_modules
cp .env.example .env.local    # Preview values only, never Production
npm run hooks:install
npm run dev                   # :3000, dev sign-in on (PORTAL_DEV_SIGN_IN=off to close it)
```

## Verification

- `npm run gates` runs every credential-free CI check plus the build; `-- --fresh` ignores cached passes, `-- --build` forces the build. Add new checks to both `scripts/gates.mjs` and `.github/workflows/ci.yml`.
- A new secret key format goes in both `.github/trivy-secret.yaml` and `.github/scripts/check-trivy-secret-canary.cjs`.
- Preview only: `node scripts/verify-schema.mjs --target branch`, `npm run test:db`, `npm run db:parity` ([test tiers](test/README.md)).
- Report anything you could not run; never imply it passed.

### Shared machine

One heavy command at a time (8 GB Mac), including from subagents. `gates` queues itself; run others as `npm run solo -- <command>`. While iterating, run only the affected check, and reuse worktrees.

### By change type

| Change | Also do |
| --- | --- |
| Patient copy / locales | `npm run build` (5-locale parity) |
| Routes, actions, intake | `npm run test:unit`, green `supabase-integration` |
| Imports across folders, domains or parts | `npm run lint` |
| Migrations, RLS, RPCs, seed | the Preview checks above, green `supabase-integration` |
| Portal-visible tables/columns | update `scripts/demo-data/` (incl. `sql.mjs` table lists), `npm run demo:data -- check` |
| UI | before/after screenshot or clip in the PR ([ui-reference](ui-reference/README.md)) |
| CI / dependency automation | `node --test .github/scripts/*.test.cjs` |

## Supabase Preview Branch workflow

Child branches share their integration branch's Preview database; only integration branches targeting `main` get a new one. It holds fictional data only, so never run migrations or data resets while others or CI are using it. Prefer a new forward migration to rewriting a pushed one.

## Adding a component from ui-sdk

1. Check `src/design/ui/`, then `node_modules/@ui-sdk/react/docs/`; never guess an API. Keep `@ui-sdk/core` and `@ui-sdk/react` on one exact version.
2. Wrap it in `src/design/ui/` under the ui-sdk's part names. If none exists, build on `@ui-sdk/core` (see `reorder.ts`).
3. Style from `data-*` state with `--motion-*` tokens (keyboard-opened popups don't move); never import `@ui-sdk/core/web.css`.
4. Popups render in place in the top layer, so parent selectors still apply. Use `Field` for labels and errors, not hand-written ARIA.
5. Colors come from the token bridge in `src/app/globals.css`: no color literals, no redeclared radius or font tokens.

## Commits, PRs, and merging

Commit as `type(scope): summary` with a why. Fill in the PR template honestly. `main` deploys Production: merge only with required checks green and conversations resolved, never by bypass.

## Shipping to production

1. Merge to `main`; Vercel deploys and `Production Verification` runs.
2. Migrations are separate: keep Supabase **Deploy to production** off, apply only with explicit authorization, then run `SUPABASE_PREVIEW_BRANCH=0 node scripts/verify-schema.mjs --target prod` (read-only).
3. Set env vars with `printf '%s' "$VALUE" | vercel env add NAME production`; redeploy after rotating. No secrets in `NEXT_PUBLIC_*`; no admin-capable GitHub App keys in Preview.
4. Password recovery, per environment: Site URL, `/admin/auth/confirm` redirect allowlist, 1-hour OTP, 60s resend, public signup off; Production also needs custom SMTP and `supabase/templates/recovery.html`.
5. Incidents: for outages check Vercel and Supabase status; for missing notifications check the queue, Settings → Recipients, `request_events`, then Resend. Rotate leaked secrets immediately (they stay in git history).
