# Contributing — Westchase GI

How to contribute to this repository: setup, verification, commit/PR/merge discipline, and
the path to production. [`ARCHITECTURE.md`](ARCHITECTURE.md) explains how the system runs,
where state lives, and which files own each behavior. Read its system map and the section for
your change before editing. The non-negotiable product and security rules are in
[`AGENTS.md`](AGENTS.md).

Product truth lives in `PRODUCT.md` (patient-site and staff-portal registers) and `DESIGN.md`.
Repository custody facts are summarized in [`README.md`](README.md); the design of every
external connection is in [`ARCHITECTURE.md`](ARCHITECTURE.md#external-interfaces).

The agent that picks up a task does all of it, backend and frontend, and may delegate part of it
to a subagent in its own harness; [AGENTS.md](AGENTS.md#task-ownership) has the rule. UI is
implemented and verified against repository components and brand tokens. Claude Design is
optional; approval there is not a contribution or merge requirement.

## Before editing

1. Find the change in the architecture
   [common starting points](ARCHITECTURE.md#common-starting-points).
2. Read the matching execution path, source-of-truth entry, and trust boundary. Do not infer
   authorization, atomicity, or failure behavior from the UI.
3. For appointment-request states, commands, queue behavior, history, notifications, printing,
   or workflow controls, also read `src/lib/portal/requests/workflow/contracts.ts`, which owns the state vocabulary and
   normalization rules.
4. For user-visible work, read `PRODUCT.md`, `DESIGN.md`, and
   [`ui-reference/README.md`](ui-reference/README.md).
5. Use the [change-type matrix](#by-change-type) to choose the required checks before coding.

## Setup

```bash
npm ci
cp .env.example .env.local   # fill in real values; this is the variable inventory
npx playwright install chromium
npm run dev                  # serve :3000; never refreshes the database
npm run demo:data -- check   # offline demo dataset held to the bar
npm run dev:patients -- inspect  # read-only fixture plan for this checkout
npm run dev:mission          # the E2E stack's server on :3100
```

`npm run dev` and `npm run dev:mission` set `PORTAL_DEV_SIGN_IN=enabled` unless the shell
already set it, so the shared preview username and password sign in as the seeded admin.
Playwright sets the same default for its runner and the server it starts. Dev sign-in fails
closed everywhere else: `src/lib/portal/auth/dev-sign-in.ts` turns it on only for Vercel Preview and
Development or that flag, and never when `APP_ENV` or `VERCEL_ENV` is `production`. Run
`PORTAL_DEV_SIGN_IN=off npm run dev` to see the closed sign-in form.

`npm run dev` and `npm run dev:mission` never seed. `DEV_SEED` is retained only as
an inspection hint for older environments: neither `DEV_SEED=1` nor an unset value
triggers seeding, and `DEV_SEED=0` does not disable an explicit regeneration command.
E2E remains on `supabase/seed.sql`.

### Portal demo data

Every dataset that a person reviews or demos in the staff portal meets one bar. An audience
cannot tell it from a working clinic, and it holds only rows the database or portal could have
written. `scripts/demo-data/checks.mjs` encodes the bar, and `npm run demo:data -- check` runs
it. A generator change that fails it is below the bar.

The bar, as properties a reviewer can see:

- **Staff are the practice's staff.** Clinicians, providers, note authors and signers come from
  `src/lib/patient-site/providers.ts`, so they always match the website. Clinician accounts use
  `@preview.westchase.test` addresses.
- **Patients read as people.** Each patient has a unique first and last name, a `@mock.com`
  address, and a fictional `555-01xx` phone number. No patient shares a staff member's surname.
  A field never contains fixture words (`TEST`, `seed`, `example`, `lorem`, `placeholder`,
  `dummy`).
- **Notes read as the clinic writes them.** Patient messages sound like patients. Staff notes,
  clinical notes and cancellation reasons are specific and clinical. Staff-written text uses
  "the patient" and never assumes a gender.
- **Every row is one the system could have written.** No provider is double-booked. Each
  appointment ends after it starts and was created before it starts. A note is either fully
  signed or a draft. Billing versions and running balances chain in time order and agree with
  the account. Request transitions start at `new` and match each request's status and version.
  A booked request links to its appointment at the same time. Timestamps are whole seconds, as
  the portal writes them. Revision, scheduling-change and audit history is derived from the
  rows it describes.
- **Every state a demo walks through is present.** Today has a full clinic. The next weeks fill
  up in a realistic way. History includes completed, cancelled and no-show visits. Requests sit
  in New, Call again, Scheduled and Closed, in several locales. Some notes are unsigned drafts,
  and some accounts carry a balance.

Clinic hours, the location rotation and the time-off week are invented. When the practice
supplies real hours, put them in `scripts/demo-data/roster.mjs`. The history window and office
holidays follow the reference clock, so a later reset stays current.

```bash
npm run demo:data -- check   # offline: generate, hold to the bar, print the summary; exit 1 below it
npm run demo:data -- audit   # read-only: counts and the bar against the branch's live content, without e2e fixtures

# After inspecting and coordinating the shared Preview with other users and CI:
npm run demo:data -- reset --confirm-target "$SUPABASE_BRANCH_PROJECT_REF" --shared-preview-ready

# Reproduce a dataset exactly: the same seed, reference clock and staff accounts give the same rows.
npm run demo:data -- reset --seed westchase-demo-v1 --now 2026-10-02T21:17:00Z \
  --confirm-target "$SUPABASE_BRANCH_PROJECT_REF" --shared-preview-ready
```

`reset` uses the same target rules as `dev:patients`: a hosted Preview branch ref on the
allowlist, distinct from Production, with `--confirm-target` and `--shared-preview-ready`.
It also needs the branch's `POSTGRES_URL` (or `POSTGRES_URL_NON_POOLING`), the Supabase CLI,
and an authenticated `gh`. Before it writes, `reset` does four things:

1. It refuses while any `supabase-integration` run is in flight.
2. It finds or creates each clinician's auth user, with an unusable random password, and
   removes stranded `@example.test` end-to-end users.
3. It requires `--operator` or `PORTAL_SEED_ADMIN_EMAIL` to be an active admin profile. The
   operator becomes the front-desk actor.
4. It generates the dataset and holds it to the bar. Below the bar, nothing is written.

The replacement then runs in one transaction. It wipes patients, requests and their history,
scheduling, clinical records, billing, sourced audit rows, clinician profiles and the
`dev:patients` `/seed` requests. It keeps auth users, admin profiles outside `@example.test`,
notification recipients and unsourced audit rows. A failure leaves the previous data in place.
`reset` finishes by comparing live counts with the dataset and auditing the live content.

When a migration adds a table or column the portal shows, the change is not complete until it
also updates the generator in `scripts/demo-data/`, the bar where needed, and `TABLES` and
`PORTAL_TABLES` in `scripts/demo-data/sql.mjs`. A reset against a schema the generator does not
cover fails inside its transaction.

Two fixture sets are outside this bar, because their assertions depend on fixed values:

- **End-to-end fixtures.** `supabase/seed.sql`, `@example.test` users, and rows the e2e harness
  sweeps: `TEST` names and `.test` or `queue-` addresses. `audit` skips these rows and reports
  how many it skipped.
- **The `dev:patients` profiles.** These remain the recoverable tool for staging the request
  worklist on its own, below.

### Development appointment fixtures

The CLI defaults to read-only `inspect`. Run it from the checkout serving the app;
it reports the checkout, branch, commit, selected `.env.local` (or `--env-file`),
environment precedence, validated target, current and planned stored/UI counts,
related-record counts, replacement boundary, and any recovery journal. Process
environment overrides the selected file. Output omits patient fields and credentials.

The `portal-review` profile always creates 32 fictional requests: 10 New, 12 Call
Again (10 due, one stale without a date, one future callback), five Scheduled, and
five Closed. Scheduled stores `booked`; Call Again stores `contacted`. Each request
has a creation event; contacted requests have a matching callback history entry;
scheduled requests have a future appointment. `--profile custom` uses the
`DEV_SEED_*` count overrides in `.env.example`. `--seed` and `--now` reproduce
content, dates, and scenarios using the app's queue/state contracts. Database IDs
are fresh for every replacement so both batches can coexist safely during staging.
Use the same reference clock when verifying a reproduced scenario; without `--now`,
the clock is the current time and callbacks naturally move between attention buckets.

```bash
npm run dev:patients -- inspect --profile portal-review
npm run dev:patients -- verify --profile portal-review

# After inspecting and coordinating a shared Preview with other users and CI:
npm run dev:patients -- regenerate --profile portal-review --confirm-target "$SUPABASE_BRANCH_PROJECT_REF" --shared-preview-ready

# For an intentionally configured loopback development database:
npm run dev:patients -- regenerate --profile portal-review --confirm-target local

# Reproduce a scenario; use the same seed/clock for inspect, regenerate, and verify:
npm run dev:patients -- inspect --profile portal-review --seed review-1 --now 2026-09-16T19:45:13.000Z

# If a run was interrupted, inspect first, then recover against that same target:
npm run dev:patients -- recover --confirm-target "$SUPABASE_BRANCH_PROJECT_REF" --shared-preview-ready

# Optional authenticated HTTP proof using an existing session (no sign-in):
npm run dev:patients -- verify --app-url http://localhost:3000 --storage-state /path/to/existing-playwright-state.json
```

Replace `$SUPABASE_BRANCH_PROJECT_REF` with the literal ref printed by `inspect`
if it is only in `.env.local` and not exported in the shell. Hosted targets require a
matching HTTPS Supabase URL, Preview branch marker/ref, explicit allowlist
(`DEV_SEED_ALLOWED_PROJECT_REF`, falling back to `PLAYWRIGHT_ALLOWED_SUPABASE_PROJECT_REF`),
and distinct Production refs/URLs. Both configured Supabase URLs must agree. CI
regeneration and Production targets are refused. The branch ref takes precedence
over the legacy `SUPABASE_PROJECT_REF` alias. `--confirm-target` is required for
regenerate/recover; hosted writes also require `--shared-preview-ready`.

Replacement is recoverable, not a database transaction. It validates the existing
scope and app read first, saves a private journal, inserts and verifies the complete
new batch and events, then deletes only the recorded old `/seed` IDs. Insert failure
rolls back only the staged batch, leaving the previous requests available. An
interrupted retirement keeps the complete new batch; `recover` finishes retirement
or rolls back incomplete staging according to the journal. A changed or protected
record stops automatic recovery for review. Do not delete the journal or edit
records while recovering. The journal is mode `0600` under the repository's common
Git directory; it contains only the synthetic scope and a digest of the preserved
scope. Successful verification removes it and leaves a counts-only receipt.

The boundary requires `/seed`, a known fictional name, its matching `mock.com`
address, and an `81355501xx` phone. Retention holds, patient/appointment links, or
retained audit history block replacement. Verification checks the selected profile,
creation/callback history, lifecycle fields, removal of old related records, and
unchanged non-seed requests plus their related records. A standalone `verify` cannot
prove historical preservation; that proof is recorded during regeneration/recovery.
Every verification exercises the app's `readRequestWorklist` service against the
target using an existing active, onboarded `PORTAL_SEED_ADMIN_EMAIL` identity.
It never signs in. HTTP verification is reported separately and requires the two
optional arguments shown above.

Keep other users and CI idle through completion: both batches can be visible briefly,
and the target lock coordinates only this repository's checkouts on this host. It
does not fence writers on other machines. For a future need to reset an actively used
shared Preview without this coordination, add a transactional fixture-replacement
RPC and test concurrent writers in the disposable GitHub Supabase suite. Acceptance
criteria: no externally visible partial/duplicate batch, unchanged protected and
non-seed records under concurrent commands, and rollback of every child-write failure.
That migration and deployment are outside this CLI change.

The workflow tests use an in-process loopback HTTP database stand-in and the actual
app parsing/read service. They challenge insertion/cleanup failures, interrupted
retirement, concurrent edits, protected records, truncated reads, and app response
disagreement. These prove CLI orchestration and transport handling, not live SQL/RLS
or foreign-key behavior. The disposable `supabase-integration` gate remains the
database integration authority; never run that Docker suite on Jason's Mac.

### Fresh local staff-portal browser proof

Use this workflow when a task explicitly asks for an independent browser reproduction against
the exact uncommitted checkout. It proves the local server, seeded staff authentication, an
existing synthetic request, the request popover, its companion full-record sheet, and an inspected
capture. Keep it read-only: do not choose an outcome, save a request, submit a form, regenerate
fixtures, or change application source.

Choose the provider from the target. Use the registered `mcp__stagehand_local__*` tools for a
localhost checkout; they launch an isolated Chrome profile and can own the worktree's development
server. Use `mcp__browserbase__*` only for a hosted Westchase GI Preview or another public URL.
Browserbase cannot prove uncommitted local source, and localhost must not be exposed to make it fit.
The owner-oriented `CLAUDE.md` route assumes an already running server and an authenticated Claude
Browser pane. It remains useful for ordinary frontend work; this fresh Stagehand route applies only
when the reproduction is explicitly authorized.

1. Call `mcp__stagehand_local__start` with the absolute checkout path in `worktree` and the
   authored viewport (normally `desktop`). Let it run the default `dev` script; do not shell a
   second server. Use the returned `appOrigin`, because its loopback port is allocated per session.
   An `audit` and absolute `evidenceDir` are optional for durable evidence.
2. Navigate to `${appOrigin}/admin` using `localhost` and confirm with `read_page` that the fresh
   session reaches `/admin/login`. Call `sign_in({ origin: appOrigin })` with no credentials in
   the arguments. The helper reads `PORTAL_SEED_ADMIN_EMAIL` / `PORTAL_SEED_ADMIN_PASSWORD` from
   its MCP environment, Keychain, or the worktree `.env.local`; never copy, print, or pass them.
   Read the authenticated page again and confirm the queue is visible.
3. Inspect the current page with `snapshot` or DOM-only `evaluate`. If session health reports
   `modelConfigured: false`, natural-language `act`, `observe`, and `extract` are unavailable;
   use page-derived deterministic `act.action` objects instead. An action's `success: true` means
   that the tool dispatched the action, not that the page reached the intended state.
4. Choose one visible queue control whose current aria-label starts with `Open request for `. Use
   its observed exact selector and a state-based wait, then confirm the popover with `read_page` or
   `evaluate`. Keep the selected name as a local comparison value rather than hardcoding a patient
   or phone number into the recipe.
5. Inspect for a visible `button.wgi-record-foot` in that popover. This selector is the one
   established by the local readiness proof. Replay a deterministic click action with
   `method: "click"` and `arguments: []`, waiting for a non-empty sheet name, for example:

   ```text
   document.querySelector(".wgi-sheet-name")?.textContent?.trim().length > 0
   ```

   Re-read the page and verify that `.wgi-sheet-name` identifies the same selected request and
   that the popover and sheet are visible together. If a click reports success but the sheet is
   absent, inspect the current DOM and wait condition once before reporting the observed tool/UI
   boundary; do not guess at a new selector or call it a product defect from the tool result alone.
6. Capture with `mcp__stagehand_local__screenshot`, using an absolute `saveTo` path and browser-side
   `redact` selectors for the staff account or other non-synthetic identity. Screenshot results are
   metadata-only. Inspect the actual image through `evidence_get({ id, inline: true })` or the saved
   path with an image viewer, and record whether both surfaces are visible. Confirm dimensions when
   useful (desktop is 1440 × 900). Keep individual request evidence outside the checked-in UI atlas
   unless the task specifically authorizes that location.
7. Always call `mcp__stagehand_local__end`, including after a failure. Confirm `active: false`,
   `closed: true`, `devServerStopped: true`, and an empty `cleanupErrors` list. A listener check or
   failed request to the dynamic port can corroborate that the server is off. Do not leave Chrome
   or the managed development server running.

Known, evidence-backed recovery is small: after `LOCAL_MODEL`, switch to deterministic actions;
after a stale or completed session, end it and start fresh; after a successful click with no visible
state change, re-read and inspect once. Never install a model key, reseed, weaken authentication,
expose localhost, or edit application code as a workaround for this proof.

`.env.local` may point the default environment at the Git branch's ephemeral **Supabase
Preview Branch**; Production values live under the `_PROD`-suffixed names and in Vercel.
Never point local tests at Production — the E2E target guard requires an explicit Preview
Branch marker (or the optional loopback `local` sentinel) and rejects Production.

Node version is pinned in `.nvmrc`. It deliberately does not live in `engines.node`: Vercel
reads that field and would take Production off the version chosen in Project Settings.

## Verification

### Standing gates

Every change must pass these repository-wide checks:

```bash
npx oxlint
npx oxfmt --check
npx react-doctor@latest --verbose
npm run build
```

Oxlint must report zero warnings and errors, oxfmt must report no drift, React Doctor must score
100 on a clean checkout, and the production build must compile and typecheck. A focused check
adds coverage for the changed behavior; it does not replace these gates. UI-visible changes also
require the [visual evidence](#ui-changes) described below.

`npm run gates` runs the four in that order: one line for each clean gate, the full output of a
failing one, and a non-zero exit when any fails. In a checkout without `.env.local` it builds
against the no-credentials placeholders below.

### What to run — without credentials

This set mirrors the CI `quality` job (`.github/workflows/ci.yml`). It needs no
`.env.local`, no Supabase project, and no secrets, so it is the complete verification
surface available to an agent or contributor working in a clean container:

```bash
npm ci --no-audit --no-fund
npm run local-only:check
npm run local-only:verify
node --test .github/scripts/dependency-automation.test.cjs
npm run lint -- --deny-warnings
npm run fmt:check
node scripts/verify-review-flyers.mjs
npm run test:unit
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 \
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=ci-public-placeholder \
  SUPABASE_SERVICE_ROLE_KEY=ci-server-placeholder \
  PORTAL_BASE_URL=http://localhost:3100 \
  npm run build
```

CI also scans the checkout for secrets with Trivy and the rules in
`.github/trivy-secret.yaml`, and restores `.next/cache` before the build.

`npm run lint` (`oxlint` from the repository root) is the repository's sole linter command.
The `quality` job runs it with warnings denied.
Oxlint recursively checks owned JavaScript and TypeScript files in every subdirectory — `src/`,
`e2e/`, `scripts/`, `.github/scripts/`, and root configs — with the migrated Next.js, React,
accessibility, import, and TypeScript rules plus the vendored anti-slop rules. Dependencies,
generated output, agent assets, and the plugin's own source are excluded. The Oxc editor
extension uses the same `.oxlintrc.json` for the whole workspace.

`npm run fmt` (`oxfmt`) is the repository formatter; `npm run fmt:check` reports drift
without writing. House rules live in `.oxfmtrc.json`: 100 columns, double quotes, semicolons,
trailing commas, preserved object wrapping, grouped imports, and Tailwind class order from
`src/app/globals.css`. Markdown and generated trees are left alone. The
`quality` job runs the format check.

`npm run doctor` and `node scripts/verify-no-secrets.mjs` also run with no credentials.

`npm run doctor` caveat: it scans the working tree, including untracked build output like
`.next/` and `.next-e2e/`, whose bundled third-party sourcemaps trip the artifact-secret
rule. A local score can sit far below the CI score for reasons unrelated to your change.
Read the path on every finding: anything under a build directory or `node_modules` is local
noise — never "fix" it by editing generated files. The repository standard is a clean 100
on a clean checkout.

### How to contribute with a Supabase Preview Branch

```bash
npm run test:e2e:boundaries                   # Auth, RLS, RPC, throttling, lifecycle, PostgREST
npm run test:e2e:portal                       # staff-portal journeys (boots :3100 itself)
npx playwright test e2e/portal/requests.spec.ts --project=chromium   # one spec
node scripts/verify-schema.mjs --target branch # schema, RLS, RPC, seed state
npm run ui:reference:portal                   # staff-route UI captures
```

Choose the database before publishing a new remote branch. Record the Git branch, intended
merge destination, database-owning integration branch, Supabase project reference (never its
credentials), and setup evidence in the PR or tracked handoff.

- A branch merging into another working branch inherits that branch's existing Preview database
  and migration baseline. The active portal integration branch is PR #224,
  `portal/appointment-workflow-experience`; all branches feeding it use its database.
- A new independent integration branch establishes a Preview database from its intended schema
  baseline. Record that baseline explicitly; do not assume Production contains unmerged work.
- `Supabase Preview` is required only during new remote branch setup. For a newly provisioned
  database, retain its successful configuration/migration/seed deployment evidence. For an
  inherited database, retain the owner's setup evidence and verify the new branch's connection.
  Neither child PR creation nor later commits require another database or another provisioning
  check. Creating or reconnecting a database requires fresh readiness verification.

The Vercel deployment must use the selected database's project reference and the intended Git
commit. Different Git branches may use the same Preview database. Verify that relationship
explicitly; matching Git branch names alone do not prove a valid environment.

For a workstation run, export credentials from
`supabase branches get <database-owning-git-branch> --project-ref <production-ref> --output env`,
map them to the names in `.env.example`, and set `SUPABASE_PREVIEW_BRANCH=1`.
`e2e/harness/target-guard.ts` binds the project reference to the URL, requires the hosted-branch
marker, and rejects Production before the first database call. [`test/README.md`](test/README.md)
describes the test tiers and shared harness.

`npm run e2e -- <playwright arguments>` is the workstation entry point for these runs. It sets
`SUPABASE_PREVIEW_BRANCH=1` and `NEXT_DIST_DIR=.next-e2e` unless they are already set, stops before
starting anything when another checkout's server holds :3100 (Playwright reuses whatever answers
there, so the run would test that checkout's code), and keeps the machine awake until the run ends.
`--branch-env <path>` loads the branch's variables from a file; a value already in the environment
wins over the file, and the file wins over `.env.local`. The target guard still decides whether the
database is safe.

`.next-e2e` is the only alternate build directory. An output directory that is not ignored enters
Tailwind's source scan and breaks the stylesheet of a dev server already running from the same
checkout, so do not introduce another one. A worktree installs from the lockfile; `node_modules` is
never linked or copied between checkouts, because Turbopack rejects a linked tree and `npm ci` can
follow the link and empty the other checkout's dependencies.

Coordinate use of the database across the entire branch stack. Never run two Playwright
processes, fixture resets, or conflicting migrations against it concurrently, including CI jobs
from different PRs. Sequence schema changes with the integration branch owner and preserve
compatibility with other branches still using that database. Only fictional fixtures belong there.

### Automation alignment

`.github/workflows/supabase-dependency-integration.yml` implements the branch-selection policy
above on every pull request:

1. The `database owner` job walks the open pull-request chain from the head to the branch that
   merges into `main`. That branch owns the Preview database; every branch above it inherits.
   A base with no open pull request fails the job, because its database is unknown.
2. The `preview readiness` job waits without holding the database. For the database owner it
   waits for `Supabase Preview` to complete on the exact head and reports its conclusion; an
   inherited head does not wait for it. It then verifies the Vercel Preview attestation. A
   mismatch fails the owner's run and is a warning on an inherited run, because the locked job
   tests on credentials it loads itself. Its outputs carry the project reference and the
   conclusion, never credentials.
3. `supabase-integration` runs one job per database at a time. GitHub keeps one waiting run per
   database; a third arrival cancels the waiting one, which then needs a re-run. When an earlier
   job fails, this one runs and fails, so the required check is never skipped on a ready PR.
4. It loads the owner's credentials and refuses a project reference that differs from the one
   readiness checked. Immediately before the seed it confirms the commit is still the pull
   request's head; a superseded commit fails there, and the newer head's run replaces it.
5. `scripts/verify-migration-lineage.mjs` compares `supabase/migrations/` with the database's
   applied versions. Every local migration must be applied. A version only the database has
   passes when the owner's branch or an open pull request into it carries the file; anything
   else fails and names the version. The step summary lists both directions.
6. Seed, schema verification, the unit tests, and the Drizzle/PostgREST parity check follow.

`.github/scripts/dependency-automation.cjs` gates merges on `supabase-integration`, which
carries the lineage verdict; `Supabase Preview` is setup evidence only.

The hosted Supabase GitHub integration still creates a Preview database for a child PR whose
base is an integration branch (PR #380 received `ogbsgdhbpcfeszoksmdl`). CI never uses that
database; a Vercel Preview wired to it shows up as the inherited-run attestation warning. Align the hosted integration and
GitHub branch protection in their own settings; keep automatic Production deployment disabled,
and report a mismatch without bypassing protection.

**Honesty rule:** if you cannot reach a Supabase project, run the credential-free set and say
plainly that the credentialed suite did not run. "Not run" is an acceptable answer; silently
implying a pass is not. Never describe the full suite as passing on the strength of the
smoke test.

### By change type

The checks below are added to the standing gates.

| Change | Read first | Additional checks |
| --- | --- | --- |
| Patient copy / locale content | [Localized patient reads](ARCHITECTURE.md#localized-patient-reads) and [trust boundaries](ARCHITECTURE.md#trust-boundaries) | `test:e2e:public`; `e2e/portal/intake-form.spec.ts` when form behavior shifts |
| Intake form / API / persistence | [Patient appointment intake](ARCHITECTURE.md#patient-appointment-intake) | `e2e/portal/intake-api.spec.ts`, `e2e/portal/intake-form.spec.ts` |
| Portal page, route, or action | [Portal identity, authorization, and reads](ARCHITECTURE.md#portal-identity-authorization-and-reads); add `src/lib/portal/requests/workflow/contracts.ts` for queue work | The `e2e/portal/` spec for the route (`requests.spec.ts`, `lifecycle.spec.ts` for the work panel) |
| Migration, RLS, RPC, or seed | [State and persistence](ARCHITECTURE.md#state-and-persistence) and [trust boundaries](ARCHITECTURE.md#trust-boundaries) | `verify-schema --target branch` and `test:e2e:boundaries`; documented migration deployment to the selected database and green `supabase-integration` on the exact head |
| Portal demo data, or a migration adding a table or column the portal shows | [Portal demo data](#portal-demo-data) | `npm run demo:data -- check`; after a coordinated `reset`, `npm run demo:data -- audit` on the branch |
| Email paths | [Email](ARCHITECTURE.md#email) | `e2e/portal/intake-api.spec.ts` and `e2e/boundaries/recipients.spec.ts` |
| UI-visible change | `PRODUCT.md`, `DESIGN.md`, and [`ui-reference/README.md`](ui-reference/README.md) | Refresh covered `ui-reference/` images; before/after screenshots in the PR conversation; video when the change is a new workflow or has multiple authored steps |
| CI / dependency automation | [Common starting points](ARCHITECTURE.md#common-starting-points) | Review the workflow and `.github/scripts/dependency-automation.cjs` diff |

`supabase-integration` remains the current-head database/application gate. It uses only the
selected Preview database's credentials, verifies schema/RLS/RPCs, and exercises Auth refresh,
SSR sessions, closed Data API boundaries, shared throttling, field caps, lifecycle boundaries,
and PostgREST persistence/relationships. A successful setup check does not replace these tests.
For schema changes, also record the migration versions applied to that database; a setup check
from an earlier commit cannot establish that a later migration was applied.

Preview Branches apply only migration files they have not recorded yet. Prefer a new forward
corrective migration after a pushed migration changes. If an unmerged migration must be rewritten,
coordinate a clean replay and verification with everyone using the database. Do not recreate a
shared database by closing/reopening a child PR, or hand-patch it into an unreproducible state.

### UI changes

Open [`ui-reference/README.md`](ui-reference/README.md) before frontend work. Refresh the
affected images against the matching local or Preview origin; use the default live-origin
capture after deployment for public pages. The portal atlas covers only the top-level
staff routes, the Schedule's week and Day views and the Settings window's panes with the Preview Branch
seed identity, redacts
in-browser, and never runs against Production.

UI-visible work also has to satisfy the [visual evidence](AGENTS.md#visual-evidence) gate:
before and after screenshots in the pull-request conversation, or a video of the authored
path when the change is a new workflow or has more than one step. Committed atlas images
alone do not pass the gate.

## Commit messages

Use **imperative `type(scope): summary`** subjects and a short **why-focused** body:

- `fix(hours): align Carrollwood Friday close with front-desk sheet`
- `feat(i18n): add Vietnamese nav labels for prep hub`

**Prohibited:** vague or generated messages (`update files`, `fix stuff`, `WIP`, emoji-only
subjects).

## Pull requests

**The review-ready PR is the default path for all normal source, content, and UI changes.**
The template (`.github/PULL_REQUEST_TEMPLATE.md`) is the contract: summary/why, scope,
verification with evidence (paste output or CI links; check only what actually ran), UI
screenshots — or a workflow video — in the PR conversation for visible changes (or an
explicit N/A), medical/content provenance when
compliance-sensitive text changes (provider credentials are verbatim — see
`src/lib/patient-site/providers.ts`), risk/rollback, and deployment impact.

Keep PRs small and single-purpose. Link the issue. Anything unverified (links, facts,
locales) stays out until verified — see `PRODUCT.md` design principle 1.

## Merging

`main` is protected and **is production**. The merge policy requires current-head `quality`,
`react-doctor`, `Vercel`, and `supabase-integration` statuses plus resolved conversations; force
pushes and deletion remain blocked. Verify actual protection before merging and report policy
mismatches without requesting a bypass. Treat every merge as patient-facing unless the change
is explicitly non-user-visible (tooling, governance, docs-only).

Before merge, confirm those checks passed on the **exact head** against the selected Preview
database, and retain the branch-setup record described above. Skipped, pending, missing, stale,
or failed required checks withhold the merge. `Supabase Preview` is required only for establishing
the remote branch's database setup, with inherited setup evidence for branches sharing an
integration database. It is not a recurring current-head or database-change-only requirement.

A green React Doctor check proves execution, not a clean result. Inspect the report and require a
score of 100 on the exact head.

**Direct push to `main`** is for urgent production hotfixes only (admin), and must carry the
same verification evidence a PR would (CI green, live spot-check, rollback noted). Normal
changes never request a bypass.

## shadcn registry procedure

AGENTS.md "shadcn/ui" holds the rules; this section holds the procedure those rules point at. The
paragraphs below moved here from AGENTS.md unchanged.

Use the package's named exports when separate class joining, merging, or types are needed;
do not recreate the `clsx` plus `tailwind-merge` wrapper. The project uses Tailwind v4, which
the `cn` merge engine supports. Dependencies still used by other packages may remain in
`package-lock.json`; that does not make them direct application dependencies.

For helper migrations, follow `CONTRIBUTING.md` "Class-name helper updates". Apply them to
both approved components and registry bundle inputs, record mechanical stock-source changes
in `src/components/stock/MANIFEST.json`, and regenerate the local design bundle. Class merging
must preserve the existing recipes, brand tokens, and call-site overrides.

`.ds-sync/` is the machine-local toolchain; `.design-sync/` holds project-specific pipeline
source and previews; `ds-bundle/` is generated output. `local-only-paths.json` governs all three.
Run `npm run local-only:write` after changing their reasons. First run
`node .design-sync/ds/build-ds.mjs`, then regenerate the bundle with
`node .ds-sync/package-build.mjs --config .design-sync/config.json --node-modules node_modules --entry .design-sync/ds/entry.ts --out ds-bundle`,
then `node .design-sync/ds/copy-assets.mjs`.

Reconciliation procedure — run after **every** CLI operation that touches CSS:

1. Commit or stash a clean checkpoint of `src/app/globals.css` **before** running the command.
2. Run the command, then `git diff src/app/globals.css` and reject or rewrite anything that:
   - adds OKLCH color literals to the semantic `:root` / `.dark` blocks — every semantic token
     must reference a brand `--color-*` token. Light `--destructive` reads the coral ramp
     (`--color-coral-700`); the single permitted literal is the dark `--destructive`, because
     dark mode is not a shipped surface;
   - touches the brand `@theme` block, its comment header, or any brand token value;
   - re-declares `--radius-*` inside the bridge's `@theme inline` block — the brand `@theme`
     owns the radius namespace (`--radius` 0.625rem, sm 0.375rem, lg 0.875rem);
   - injects `@apply` into the base layer (`border-border`, `outline-ring/50`, `font-sans`,
     `bg-background text-foreground`) — the existing base rules already carry brand values;
   - changes the font mappings — `--font-sans`/`--font-heading` resolve to the body sans (Lato).
3. New semantic tokens a component introduces get mapped onto brand tokens in the bridge, with a
   comment naming the brand pair.
4. Rerun the full contribution loop and capture before/after screenshots — palette drift is a
   UI-visible change.

shadcn and the brand share the Tailwind `--color-*` namespace, and the later `@theme` block wins.
The brand's secondary text ink is `--color-muted-ink`, not `--color-muted`, because shadcn's
`--color-muted` is a surface tint. Before adopting a component, list the semantic utilities it
uses (`bg-*`, `text-*`, `border-*`) and check each for a brand-token collision.

Adoption starts with existing repository components and shadcn registry source. If a CLI command is needed to
supply its behavior, run `add --dry-run` / `--diff` before touching an existing recipe. Review
all generated changes, meet the repo lint bar, and preserve the token mappings. Add a product
component when a real surface consumes it. The dependencies of `stock/` remain required by
the bundle even when they have no product importer; see `src/components/stock/README.md`.

## Dependency updates

### Class-name helper updates

Components import `cn` directly from the `cn` package. `src/lib/utils.ts` re-exports it for
compatibility, and `components.json` retains its utils alias. See the upstream
[cn changelog](https://ui.shadcn.com/docs/changelog#september-2026---cn) and
[migration reference](https://ui.shadcn.com/docs/cli#migrate-cn).

When bringing older source into this convention, run from the repository root:

```bash
npx shadcn@latest migrate cn
```

Review the actual diff. The command replaces the old helper, rewrites supported package
imports, installs `cn`, and removes unused direct dependencies. Verify component imports
as well: code should use `from "cn"`, with `@/lib/utils` retained as a compatibility entry.
Scoped runs preserve old dependencies because unselected files may still need them.
Unsupported patterns require manual review; do not remove a package while source uses it.

This is a Tailwind v4 helper migration. It does not call for `init`, `apply`, a preset change,
or a component redesign. Preserve CSS, component recipes, variants, and server/client
boundaries. If class merging changes the rendered result, investigate it and satisfy the
visual-evidence gate for any resulting UI change.

Check both product source and `src/components/stock/`, since the latter supplies the design
bundle and the staff calendar. Keep its registry provenance and record the import migration
separately in `MANIFEST.json`. Regenerate the local bundle using
[DESIGN.md](DESIGN.md#local-bundle-pipeline); generated declarations and copied guidelines
must follow the updated source. Verify representative class combinations, including brand
colors, type utilities, variants, and caller overrides, against the previous helper. Run
the standing gates and report any unverified bundle or runtime behavior.

Remove `clsx` and `tailwind-merge` from direct dependencies once application and bundle
source no longer import them. They may remain as dependencies of packages such as
`class-variance-authority`; leave npm to maintain those lockfile entries. Commit the manifest
and lockfile together. A frontend dependency change still follows the normal PR checks;
it does not require a database migration or Production configuration change.

### Automated dependency updates

Dependabot npm PRs travel a guarded automatic lane. The merge controller
(`.github/workflows/dependabot-automerge.yml`) runs trusted `main` code only and never checks
out a PR. It does nothing until the queue is [turned on](#turning-the-queue-on). On each run it:

1. **Stops** when no Dependabot PR is open, or when current `main` has not passed CI, React
   Doctor, the Vercel Production deployment, and the canonical live-site smoke.
2. **Applies the admission policy** to each PR's current head: opened by Dependabot against
   `main` from this repository, every commit signed by Dependabot or GitHub Actions, only root
   `package.json` / `package-lock.json` changed, readable Dependabot metadata, and no npm
   maintainer change. Package name, SemVer class, and grouping do not matter.
3. **Requires the exact-head gates**: `quality`, `react-doctor`, `supabase-integration`, `Vercel`,
   a React Doctor result with no errors, and `Supabase Preview` where it reports. A missing,
   pending, skipped, stale, or failed gate withholds the merge.
   The first three count only as checks that GitHub Actions ran. A commit status posted under one
   of those names fails the gate.
4. **Leaves a PR that is behind `main`** for Dependabot, which rebases open PRs after each merge.
   The rebased head must pass its own checks.
5. **Merges at most one PR**, and only when GitHub itself reports it mergeable. The controller
   never posts a passing result for a PR. It then dispatches post-merge verification, and if
   other updates are open it queues one follow-up run, which starts again at step 1.

A PR that fails the admission policy stays open for a person, with the `dependencies:blocked`
label and a failed `Dependabot Auto-Merge` status that gives the reason. Merge it by hand or
close it. To hold an eligible PR, convert it to a draft.

If a PR stays behind or in conflict, comment `@dependabot rebase` on it. If its branch has commits
from anyone but Dependabot, comment `@dependabot recreate`.

The controller starts when CI, React Doctor, or the Supabase integration completes on a
`dependabot/**` branch, once a day at 21:17 UTC, and on demand:

```bash
gh workflow run dependabot-automerge.yml --ref main
```

Checks started with `GITHUB_TOKEN` emit no completion event, so a run waits up to 12 minutes for
the ones dispatched on `main`. The daily run picks up anything later, such as a delayed Vercel
status or a rerun of a failed check on `main`.

#### Turning the queue on

Every controller job is skipped unless the `DEPENDABOT_AUTO_MERGE` repository variable is `on`.
Merging a change to the controller does not start the queue. Each merge deploys to Production, so
before turning it on, close, merge by hand, or convert to draft every open update that should not
deploy by itself:

```bash
gh variable set DEPENDABOT_AUTO_MERGE --body on
gh variable delete DEPENDABOT_AUTO_MERGE   # turns it off
```

A job that has already started finishes. Cancel it to stop a merge it has not made yet.

Policy, workflow subscriptions, and regression tests change together:
`.github/scripts/dependency-automation.cjs` and `.github/scripts/dependency-automation.test.cjs`.
The tests fail if a subscribed workflow is renamed without updating the controller. Do not use
`pull_request_target`: GitHub blocks it on public repositories by default.

## Shipping to production

1. Merge to `main` → required checks → automatic deploy on the clinic-owned Vercel project →
   exact-commit production verification against the canonical site.
   `verifyProduction()` requires the matching Vercel deployment, then checks `/en`, `/api/health`,
   `/admin/login` (headers only) and `/es/contact` for a direct HTTP 200, the expected content or
   cache policy, and the `next.config.ts` security headers. A change to one of those contracts
   updates the verifier and its tests with it.
2. **Migrations promote separately.** Keep the Supabase GitHub integration's **Deploy to
   production** switch off. A green Preview Branch and merged PR establish the exact
   migration lineage; apply that committed migration to Production only after the separate
   Production decision, then run the
   [Production schema verification](#production-schema-verification). Every new
   schema-changing migration ships with a rollback sibling in `supabase/rollbacks/` (migrations
   before `20260725170000` predate the convention); after an
   approved hosted rollback, mark versions reverted in the migration ledger before any later
   push.
3. **Environment changes** go through the Vercel environment store
   (`printf '%s' "$NEW_VALUE" | vercel env add NAME production`), never into shell history
   echoes, source, or `NEXT_PUBLIC_*`. Redeploy and spot-check after a change.
4. **Rotating a credential:** generate at the provider → update the Vercel targets (and
   `.env.local`) → redeploy → spot-check (test submission on a Preview URL;
   `verify-schema.mjs --target branch`). For the GitHub App private key: generate in the
   clinic-owned App settings, update Production, redeploy, prove the live GitHub status,
   then revoke the old key — and never make the Administration-capable key available to
   Preview.
5. **Password-recovery configuration:** verify Preview Branch and Production independently
   in Supabase Auth. Each needs its intended Site URL, the exact
   `/admin/auth/confirm` redirect allowlist, a one-hour OTP expiry, a 60-second same-user
   resend cooldown, and disabled public signup. Production also needs custom SMTP and the
   template in `supabase/templates/recovery.html`, both set in its Auth settings;
   `supabase/config.toml` does not deploy the template. Preview uses Supabase's default
   recovery email, whose link `/admin/auth/confirm` does not accept, so test recovery there
   with a generated link, as `e2e/portal/auth.spec.ts` does.
   Inspect provider/Auth evidence without copying recipient addresses, email bodies, or
   bearer links. A code deploy does not prove these hosted settings.

### Production schema verification

An authorized operator runs this after a Production migration:

```bash
SUPABASE_PREVIEW_BRANCH=0 node scripts/verify-schema.mjs --target prod
```

It only observes. Every query goes to the Management API's
`/database/query/read-only` endpoint, which runs as `supabase_read_only_user`; the first query
confirms that role and a read-only transaction, and the run stops if either is missing.

| Variable | Value |
| --- | --- |
| `SUPABASE_PROJECT_REF_PROD` | The Production project reference |
| `SUPABASE_ACCESS_TOKEN` | A Supabase access token; a fine-grained one needs only `database_read` |
| `PORTAL_PROD_ADMIN_EMAIL` | The admin whose profile, Auth account, tour and recipient rows are checked |

It uses no password, API key or database URL. `SUPABASE_PREVIEW_BRANCH=0` is there because the
script reads `.env.local`, which marks a workstation as Preview; Production verification refuses
that marker, and any reference or URL that disagrees with another, before its first request.

Both targets check migrations, tables, columns, constraints, triggers, row security, policies,
grants and function definitions. Four behaviors need a sign-in or a write, so only
`--target branch` proves them, and the Production output lists each as `Not run on prod`: the admin
password sign-in, Data API denial for a signed-in user, rollback after a failed audit write, and
staff request creation. Their Production evidence is the matching grants and definitions plus a
green `supabase-integration` on the commit that carries the migration.

## Operating the system

Day-to-day incident basics (the portal's Help page covers the front-desk view):

- **Form down / database unreachable:** patients see the truthful failure state with the
  office phone and text line — never a fake confirmation. Check Vercel status, then the
  Supabase project health dashboard.
- **Portal won't load:** verify the Vercel deployment is READY and the Supabase project is
  ACTIVE_HEALTHY. The patient site keeps working — they share infrastructure but fail
  independently.
- **Notifications not arriving:** the queue is the system of record — check the request
  there first, then Settings → recipients (is the address active?), the `request_events`
  rows (what did the provider say?), then the Resend dashboard.
- **Staff reset email not arriving:** confirm the expected address and active profile in
  Settings → Staff, ask the staff member to check Inbox and Spam or Junk, confirm the link is
  no more than one hour old, and have them use the public resend action after its cooldown.
  If it still fails, an authorized operator checks Supabase Auth audit evidence and SMTP
  delivery logs. Never request the password, bearer link, or copied email content.
- **Website shows Not configured:** confirm all three `PORTAL_GITHUB_APP_*` variables exist
  on that Vercel target and redeploy. Do not print their values while diagnosing; if it
  shows an upstream failure instead, check the App installation and permissions in the
  clinic account.
- **A secret leaked somewhere:** rotate it (above). The repo's history is provably clean
  (`node scripts/verify-no-secrets.mjs`) and must stay that way.

**Data export:** Supabase dashboard backups (plan-dependent) or `pg_dump` with the database
password — the practice's data is standard Postgres, no lock-in. A downloaded export is a clinic-controlled sensitive copy;
handle and dispose of it under clinic rules.

**Verifier toolbox:**

```bash
npm run build && npm run lint && npm run doctor   # build + lint + React Doctor (100 baseline)
npx playwright test                               # full E2E contract
node scripts/verify-schema.mjs --target branch    # Preview Branch schema/RLS/RPC/seed health; writes fictional rows
SUPABASE_PREVIEW_BRANCH=0 node scripts/verify-schema.mjs --target prod   # authorized, read-only Production check
node scripts/verify-no-secrets.mjs                # git history secret sweep
node scripts/verify-review-flyers.mjs             # QR destinations + artifact fidelity
```

## Common tasks

- **Add a patient PDF:** drop the file in `public/documents/`, set that entry's `file` in
  `src/lib/patient-site/documents.ts` — the row (and, for disease sheets, the education page's take-home
  box) switches to a download link in all five languages. A slot with no real file keeps its
  honest fallback; never point at a path that does not exist.
- **Everything else** — provider updates, preps, blog posts, education topics, portal pages,
  migrations, SEO, CI: use the architecture [common starting points](ARCHITECTURE.md#common-starting-points)
  and the change-type → checks map under §Verification above.

## Access lifecycle

Repository access stays limited to maintainers with a concrete need. ASTXRTYS holds Write;
elevate to Admin only for a specific settings task, then return to Write, and revoke when the
engagement ends.
