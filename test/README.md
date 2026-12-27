# Tests: what runs where, and how to add one

The automated tests live under `test/unit/` and run with Node's built-in test runner, through
`npm run test:unit`, in CI `quality` and `npm run gates`. They need no database, credential, or
network.

- `node:test` on Node's own type stripping, loaded through `test/register.mjs`, so a test
  imports product modules by their `@/` paths. Files are `test/unit/**/*.test.ts`.
- A unit test never needs a skip; `npm run gates` fails on one.
- `test/unit/patient-site/` covers the website: the proxy, the online form links, the check that no
  page or route accepts patient information, and page weight. `test/unit/scripts/` covers the
  commands in `scripts/`.
- The workflow scripts have their own tests beside them, `.github/scripts/*.test.cjs`.
