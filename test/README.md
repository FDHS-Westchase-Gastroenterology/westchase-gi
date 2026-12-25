# Tests: what runs where, and how to add one

The automated tests live under `test/unit/` and `test/db/` and run with Node's built-in test runner.

| Suite | Where | Needs | Runs in | Command |
| --- | --- | --- | --- | --- |
| Unit | `test/unit/` | Nothing | CI `quality`, `npm run gates` | `npm run test:unit` |
| Database | `test/db/` | `POSTGRES_URL` for the Preview Branch or a loopback cluster | CI `supabase-integration` | `npm run test:db` |
| Drizzle parity | `scripts/verify-drizzle-parity.mjs` | The Supabase Preview Branch, `POSTGRES_URL` and keys | CI `supabase-integration` | `npm run db:parity` |

Nothing ever runs against Production. `scripts/target-guard.ts` binds the project
reference to the URL, requires the Preview Branch marker, and rejects the Production reference
before the first database call.

## Unit tier

- `node:test` on Node's own type stripping, loaded through `test/register.mjs`, so a test
  imports product modules by their `@/` paths. Files are `test/unit/**/*.test.ts`.
- `test/unit/lint/` runs the repository's own lint rules through oxlint's `RuleTester`.
  `architecture-boundaries.test.ts` states which layer, part, and domain may import which
  separately from the rule, so a change to that policy is made in both.
- A unit test never needs a database, a credential, or a skip; `npm run gates` fails on one.
  A test that queries a database belongs in `test/db/`.
- `test/unit/scripts/verify-schema.test.ts` runs the real `scripts/verify-schema.mjs` for both
  targets with every way out of the process replaced (`verify-schema/outbound.mjs`), and proves the
  Production run only reads. When a schema change adds a check to the verifier, add the rows it
  expects to `verify-schema/catalog.mjs`.

## Database tier

- Files are `test/db/**/*.test.ts`. Each suite takes its database from `test/db/target.ts`, which
  accepts only a loopback cluster or the Preview Branch `scripts/target-guard.ts` allows, and
  throws before connecting when `POSTGRES_URL` is missing or names anything else.
- The suites only read; the one write is the scrub test's temporary table, which lives in its own
  session and is dropped when its transaction rolls back. A local cluster is built from the
  migrations, the way `npm run db:generate` builds one.
- Two suites skip by target: the one that holds a lock runs only against a loopback database, and
  the TLS suite only against the Supavisor pooler. The two tests that read as a staff member skip
  when the database has none; the Preview Branch is seeded with them.
- `test/db/sentinel-probe.ts` is not a suite. `failure.test.ts` runs it in a child process so it
  can read every byte the process writes.
- `npm run db:parity` (`scripts/verify-drizzle-parity.mjs`) calls the same functions through
  PostgREST and through the Drizzle `rpc()` helper and requires equal results and errors. It
  refuses any target but the allowlisted Preview Branch, through `scripts/target-guard.ts`.
