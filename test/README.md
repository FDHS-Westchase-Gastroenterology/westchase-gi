# Tests: what runs where, and how to add one

The automated tests live under `test/unit/` and `test/integration/` and run with Node's built-in
test runner.

| Suite | Where | Needs | Runs in | Command |
| --- | --- | --- | --- | --- |
| Unit | `test/unit/` | Nothing | CI `quality`, `npm run gates` | `npm run test:unit` |
| Unit, on the real server | the same files | The pinned Medplum server | CI `medplum-integration` | `npm run test:unit` with `MEDPLUM_TEST_*` set |
| Integration | `test/integration/` | That server, PostgreSQL, DynamoDB Local, and a Chromium | CI `medplum-integration` | `npm run test:integration` |

Nothing ever runs against staging or Production, and nothing needs a real credential. Every person
in a test is fictional: `@mock.com`, `555-01xx`, and names CI searches the servers' logs for
afterwards.

## Unit tier

- `node:test` on Node's own type stripping, loaded through `test/register.mjs`, so a test
  imports product modules by their `@/` paths. Files are `test/unit/**/*.test.ts`.
- A unit test never needs a server, a credential, or a skip; `npm run gates` fails on one.
- Tests of commands and reads run on Medplum's own FHIR code in this process (`medplum/local/`),
  with the project deployed from `medplum/` and every access policy in force.
  `test/support/practice.ts`, `requests.ts`, and `staff.ts` open a practice; a test signs in as
  somebody and calls the same function the portal calls.
- `test/support/` can also lose an answer, delay it, or refuse it, which is how the recovery of an
  interrupted command is tested.
- The same files run on the real server when `MEDPLUM_TEST_BASE_URL`, `MEDPLUM_TEST_ADMIN_EMAIL`,
  and `MEDPLUM_TEST_ADMIN_PASSWORD` name one. Each file makes projects of its own there. A test that
  passes on one and fails on the other has found a difference in the local server: fix
  `medplum/local/`, not the test.

## Integration tier

One file at a time, because `timing.test.ts` measures the server they share.

| File | What only it can show |
| --- | --- |
| `operator.test.ts` | The pinned server is the reviewed version, configured as `medplum/settings.json` asks; a day of the operator's tool |
| `atomicity.test.ts` | A failed transaction leaves nothing, and where the server's limits are |
| `processes.test.ts` | Several servers of the portal at once, and one that is killed halfway |
| `native-scheduling.test.ts` | Medplum's own booking operations and ours leave the same calendar |
| `timing.test.ts` | Every calendar page of a month that is booked out stays within its deadline |
| `dynamo-table.test.ts` | DynamoDB does what the in-memory table does |
| `move.test.ts` | The former portal's database, built from its migrations, moved with the operator's commands |
| `content-policy.test.ts` | A real browser cannot send patient data out of a portal page |

`test/integration/medplum.config.json` is the server's configuration in CI. The workflow starts the
images `medplum-integration.yml` pins by digest and sets these:

| Setting | What it names |
| --- | --- |
| `MEDPLUM_TEST_BASE_URL`, `MEDPLUM_TEST_ADMIN_EMAIL`, `MEDPLUM_TEST_ADMIN_PASSWORD` | The Medplum server and its first administrator |
| `WGI_DYNAMODB_ENDPOINT` | DynamoDB Local |
| `WGI_FORMER_DATABASE_SERVER` | A PostgreSQL server where `move.test.ts` may create a database |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` | A Chromium browser |

A test that finds its server missing fails; it never skips. Give it servers made for the run and
thrown away after it: the tests leave their projects and tables behind.

## Adding one

- A rule of the practice: a unit test beside the others of its domain, through the domain's public
  function. Refusals count as much as successes.
- Something an identity or a role must not get: `test/unit/medplum/denial.test.ts`.
- Something only the real server, a second process, or a browser can show: `test/integration/`.
