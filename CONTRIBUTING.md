# Contributing — Westchase GI

System map: [ARCHITECTURE.md](ARCHITECTURE.md). Custody & overview: [README.md](README.md).

## Setup

```bash
nvm use                       # or any other way to the Node 24 in .nvmrc
npm ci                        # per worktree; never symlink or copy node_modules
npm run hooks:install
npm run dev                   # the site and the portal on :3000, with a fictional practice
```

`npm run dev` needs no settings, no account, and no network. Medplum, DynamoDB, email, and the GitHub bridge are stand-ins in the same process: they hold fictional records in memory, print the email the portal sends, and forget everything when it ends. It prints the sign-in it made. `-- --port 3100` picks another port, `-- --profile intake` a practice that only has new requests. It refuses to run with `APP_ENV=staging` or `APP_ENV=production`.

On **Vercel Preview** deployments of any branch, open `/admin` with username `admin` and password `123`. `npm run build` prepares the fictional practice automatically. The preview has no connection to live records, email, GitHub, or public intake. Use invented data only: when the private preview Blob store is connected (`BLOB_READ_WRITE_TOKEN` or `BLOB_STORE_ID`), demo creates, updates, and deletes persist across requests and function instances for that deployment and reset on the next deploy (without it, changes stay instance-local). The preview cookie works across instances of the same build, not across deployments. Production still requires a staff account and authenticator.

Every setting of a real environment is in [`.env.example`](.env.example). Never put a real value in this repository, and never use real patient data outside Production: people are `@mock.com` and phones `555-01xx`.

## Verification

- `npm run gates` runs every CI check that needs no server, plus the build; `-- --fresh` ignores cached passes, `-- --build` forces the build. Add new checks to both `scripts/gates.mjs` and `.github/workflows/ci.yml`.
- `medplum-integration` runs the unit suite again and the integration suite on the pinned Medplum server, PostgreSQL, Valkey, and DynamoDB Local. It needs Docker, so it runs in CI ([test tiers](test/README.md) has what runs without it).
- A new secret key format goes in both `.github/trivy-secret.yaml` and `.github/scripts/check-trivy-secret-canary.cjs`.
- Report anything you could not run; never imply it passed.

### Shared machine

One heavy command at a time (8 GB Mac), including from subagents. `gates` queues itself; run others as `npm run solo -- <command>`. While iterating, run only the affected check, and reuse worktrees.

### By change type

| Change | Also do |
| --- | --- |
| Patient copy / locales | `npm run build` (5-locale parity) |
| Routes, actions, commands, intake | `npm run test:unit`, green `medplum-integration` |
| Imports across folders, domains or parts | `npm run lint` |
| Definitions, access policies, settings | [Changing the definitions](#changing-the-definitions), green `medplum-integration` |
| What a portal screen shows | update `scripts/demo-data/`, `npm run demo:data -- check` |
| Workers | `npm run build:workers`, `test/unit/workers/` |
| Dockerfile, dependencies, Next config | green `container-image` |
| UI | before/after screenshot or clip in the PR ([ui-reference](ui-reference/README.md)) |
| CI / dependency automation | `node --test .github/scripts/*.test.cjs` |

## Changing the definitions

`medplum/` describes the project the portal runs on, and the app refuses to write to a project that has anything else.

1. Edit `medplum/definitions/` or `medplum/policies/`. Names, codes, and addresses the app uses also go in `src/platform/medplum/names.ts`.
2. `npm run -s medplum -- manifest` writes the new digest. Commit it with the change.
3. Add first, take out later: the version that runs now has to be able to read what the next one wrote.
4. Give an identity a right only when a test needs it, and add what it must still be refused to `test/unit/medplum/denial.test.ts`.
5. Never edit a deployed project by hand. `npm run -s medplum -- check` finds it, and nobody can save anything until it is put back.

Moving to another Medplum version changes `medplum/manifest.json` and the image in `medplum-integration.yml` together. Go through [What Medplum does not do for us](ARCHITECTURE.md#what-medplum-does-not-do-for-us) with it.

## Adding a component from ui-sdk

1. Check `src/design/ui/`, then `node_modules/@ui-sdk/react/docs/`; never guess an API. Keep `@ui-sdk/core` and `@ui-sdk/react` on one exact version.
2. Wrap it in `src/design/ui/` under the ui-sdk's part names. If none exists, build on `@ui-sdk/core` (see `reorder-list.tsx`).
3. Style from `data-*` state with `--motion-*` tokens (keyboard-opened popups don't move); never import `@ui-sdk/core/web.css`.
4. Popups render in place in the top layer, so parent selectors still apply. Use `Field` for labels and errors, not hand-written ARIA.
5. Colors come from the token bridge in `src/app/globals.css`: no color literals, no redeclared radius or font tokens.

## Commits, PRs, and merging

Commit as `type(scope): summary` with a why. Fill in the PR template honestly. Merge only with the required checks green (`quality`, `react-doctor`, `container-image`, `medplum-integration`) and conversations resolved, never by bypass.

## Shipping to production

A release is one container image, three worker bundles, and the definitions they were built with, all from one commit. [AWS.md](AWS.md) owns the accounts, the pipeline, and who may do what in them.

1. `npm run -s medplum -- hold`. Pages still open; nobody can save, and nothing is sent.
2. `npm run -s medplum -- deploy --credentials FILE`, then `npm run -s medplum -- canary`. The file gets the credentials of identities that are new; move them to their Parameter Store paths and delete it.
3. Start the new image and workers. Send traffic to them once `/api/ready` answers 200.
4. `npm run -s medplum -- open`. It checks everything again first, and says what differs instead of opening.
5. `Production Verification` asks the public address which commit it serves.

Going back is the same with the earlier commit, as long as its definitions can still read what was written since.

The first release also moves the former portal's records, between steps 2 and 3 and with both sides held: `medplum/importer/legacy/freeze.sql`, `export.sql`, then `grant importer`, `inspect`, `import`, `reconcile`, `revoke importer`. The former portal stays held from then on. Invite the first administrator with `npm run -s medplum -- administrator` when the export has none; everyone else gets a setup link, because passwords and authenticators do not move.

## When something is wrong

| What you see | Look at |
| --- | --- |
| Pages open but nothing can be saved | `/api/ready`: `definitions` and `held`. Then `npm run -s medplum -- check` |
| "The portal can’t be reached right now" | `/api/ready`: `identities` and `tables`. Medplum or DynamoDB does not answer |
| An alarm about `recovery-case-opened` | Activity → Needs attention, by the code in the alarm |
| Staff did not get an email | Home's delivery warning, Settings → Notifications, then the routine worker's `deliveries` runs. Never send by hand what is `unconfirmed` before asking the person |
| Someone has not received their setup link | The account worker's runs. An administrator can hand the link over from Settings → Staff |
| The only administrator lost their authenticator | `npm run -s medplum -- administrator`, after confirming who is asking |
| A secret leaked | Replace it at once; it stays in Git history. `INTAKE_SUBMISSION_KEY` and the encryption keys take the old one as retired, so nobody is signed out |
