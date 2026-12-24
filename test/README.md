# Tests: what runs where, and how to add one

The automated test suite lives under `test/unit/` and runs with Node's built-in test runner.

| Suite | Where | Needs | Runs in | Command |
| --- | --- | --- | --- | --- |
| Unit | `test/unit/` | Nothing; the database suites need `POSTGRES_URL` | CI `quality`, and `supabase-integration` with the database | `npm run test:unit` |
| Drizzle parity | `scripts/verify-drizzle-parity.mjs` | The Supabase Preview Branch, `POSTGRES_URL` and keys | CI `supabase-integration` | `npm run db:parity` |

Nothing ever runs against Production. `scripts/target-guard.ts` binds the project
reference to the URL, requires the Preview Branch marker, and rejects the Production reference
before the first database call.

## Unit tier

- `node:test` on Node's own type stripping, loaded through `test/register.mjs`, so a test
  imports product modules by their `@/` paths. Files are `test/unit/**/*.test.ts`.
- A suite that needs a database skips unless `POSTGRES_URL` is set, and only reads; the one
  write is the scrub test's temporary table, which lives in its own session and is dropped when
  its transaction rolls back. Point it at a local cluster built from the migrations (the way
  `npm run db:generate` builds one) or at the Preview Branch; the suites that hold a lock run
  only against a loopback database, and the TLS suite only against the Supavisor pooler.
- `test/unit/scripts/verify-schema.test.ts` runs the real `scripts/verify-schema.mjs` for both
  targets with every way out of the process replaced (`verify-schema/outbound.mjs`), and proves the
  Production run only reads. When a schema change adds a check to the verifier, add the rows it
  expects to `verify-schema/catalog.mjs`.
- `test/unit/db/sentinel-probe.ts` is not a suite. `failure.test.ts` runs it in a child process
  so it can read every byte the process writes.
- `npm run db:parity` (`scripts/verify-drizzle-parity.mjs`) calls the same functions through
  PostgREST and through the Drizzle `rpc()` helper and requires equal results and errors. It
  refuses any target but the allowlisted Preview Branch, through `scripts/target-guard.ts`.
