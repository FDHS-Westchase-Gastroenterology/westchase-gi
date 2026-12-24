import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import { asJsonObject, jsonSchema } from "@/lib/json";
import type { Json } from "@/lib/json";

import { checkDemoData } from "../../../scripts/demo-data/checks.mjs";
import {
  branchDatabaseUrl,
  ensureAccounts,
  planAccounts,
} from "../../../scripts/demo-data/database.mjs";
import { generateDemoData } from "../../../scripts/demo-data/generate.mjs";
import { clinicianRoster } from "../../../scripts/demo-data/roster.mjs";
import { scopeBlockers, seedRows } from "../../../scripts/dev-patients-store.mjs";
import {
  assertWriteIntent,
  loopbackOrigin,
  resolveDevTarget,
} from "../../../scripts/dev-patients-target.mjs";
import {
  countsFromEnv,
  generatePatients,
  PATIENT_NAMES,
  SEED_SOURCE_PATH,
} from "../../../scripts/dev-patients.mjs";
import {
  createAuthAdmin,
  ensureAdminUser,
  serviceRequest,
} from "../../../scripts/fixtures/auth-admin.mjs";
import {
  fictionalPhone,
  isFictionalPhone,
  isMockEmail,
  isStrandedTestEmail,
} from "../../../scripts/fixtures/fictional.mjs";
import { safeOrigin, seedPortalConfig } from "../../../scripts/fixtures/targets.mjs";

const REF = "previewrefbbbbbbbbbb";
const PROD_REF = "productionrefaaaaaaa";
const URL_BASE = `https://${REF}.supabase.co`;
const PROD_URL = `https://${PROD_REF}.supabase.co`;
const KEY = "service-key-secret";
const PASSWORD = "admin-password-secret";
const TARGET = { url: URL_BASE, serviceKey: KEY, ref: REF, kind: "preview" };
const NOW = Date.parse("2026-06-10T15:00:00Z");

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly headers: Headers;
  readonly body: Json;
}

const bodySchema = z
  .string()
  .optional()
  .transform((text) => (text === undefined ? null : jsonSchema.parse(JSON.parse(text))));

/** A stand-in `fetch` that answers from a list and keeps what was sent. */
function api(...answers: readonly (readonly [number, Json])[]) {
  const sent: Sent[] = [];
  const left = [...answers];
  const fetcher = async (url: string, init: RequestInit) => {
    const { pathname, search, origin } = new URL(url);
    assert.equal(origin, URL_BASE);
    sent.push({
      method: init.method ?? "GET",
      path: `${pathname}${search}`,
      headers: new Headers(init.headers),
      body: bodySchema.parse(init.body),
    });
    const answer = left.shift();
    assert.ok(answer, `unexpected request ${pathname}${search}`);
    const [status, body] = answer;
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { sent, fetcher, auth: createAuthAdmin(TARGET, fetcher) };
}

const user = (n: number) => ({ id: `u${String(n)}`, email: `person${String(n)}@mock.com` });
const users = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => user(from + index));

function messageOf(run: () => URL | string): string {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Error);
    return error.message;
  }
  return assert.fail("expected a refusal");
}

void describe("Auth admin client", () => {
  void it("reads on past a full page and stops at a short one", async () => {
    const { auth, sent } = api([200, { users: users(0, 100) }], [200, { users: users(100, 3) }]);
    assert.equal((await auth.list()).length, 103);
    assert.deepEqual(
      sent.map(({ path }) => path),
      [1, 2].map((page) => `/auth/v1/admin/users?page=${String(page)}&per_page=100`),
    );
    assert.equal(sent[0].headers.get("apikey"), KEY);
    assert.equal(sent[0].headers.get("authorization"), `Bearer ${KEY}`);
  });

  void it("follows next_page when the answer names one", async () => {
    const { auth, sent } = api(
      [200, { users: users(0, 2), next_page: 7 }],
      [200, { users: users(2, 100), next_page: null }],
    );
    assert.equal((await auth.list()).length, 102);
    assert.match(sent[1].path, /page=7&/);
  });

  void it("refuses a list it cannot read to the end", async () => {
    const endless = api(
      ...Array.from({ length: 101 }, () => [200, { users: users(0, 1), next_page: 1 }] as const),
    );
    await assert.rejects(endless.auth.list(), /refusing a partial list/);
    assert.equal(endless.sent.length, 100);
    for (const body of ["html", { users: "none" }])
      await assert.rejects(api([200, body]).auth.list(), /did not return a user list/);
  });

  void it("creates the seed admin when no account has the email", async () => {
    const { auth, sent } = api(
      [200, { users: users(0, 1) }],
      [200, { user: { id: "new", email: "admin@mock.com" } }],
    );
    const saved = await ensureAdminUser(auth, { email: " Admin@Mock.com ", password: PASSWORD });
    assert.equal(saved.id, "new");
    assert.equal(sent[1].method, "POST");
    assert.equal(sent[1].path, "/auth/v1/admin/users");
    assert.deepEqual(sent[1].body, {
      email: "admin@mock.com",
      password: PASSWORD,
      email_confirm: true,
      app_metadata: { role: "admin" },
    });
  });

  void it("updates an existing seed admin and keeps its other metadata", async () => {
    const existing = {
      id: "a/b",
      email: "ADMIN@mock.com",
      app_metadata: { provider: "email", role: "staff" },
    };
    const { auth, sent } = api([200, { users: [existing] }], [200, existing]);
    await ensureAdminUser(auth, { email: "admin@mock.com", password: PASSWORD });
    assert.equal(sent[1].method, "PUT");
    assert.equal(sent[1].path, "/auth/v1/admin/users/a%2Fb");
    assert.deepEqual(sent[1].body, {
      password: PASSWORD,
      email_confirm: true,
      app_metadata: { provider: "email", role: "admin" },
    });
  });

  void it("refuses a save that returns no user", async () => {
    await assert.rejects(api([200, {}]).auth.create({ email: "x@mock.com" }), /return the user/);
  });

  void it("keeps the provider's message and takes the key, password and URLs out of it", async () => {
    const leak = `bad ${KEY} and ${PASSWORD} at postgres://u:pw@host/db`;
    for (const field of ["message", "msg", "error_description", "error"]) {
      await assert.rejects(
        api([422, { [field]: leak }]).auth.create({ email: "x@mock.com", password: PASSWORD }),
        { message: "Create auth user failed (422): bad <redacted> and <redacted> at <url>" },
      );
    }
    await assert.rejects(api([500, KEY]).auth.list(), {
      message: "List auth users failed (500)",
    });
  });

  void it("does not repeat a fetch error, which can quote the URL", async () => {
    const fetcher = async () =>
      Promise.reject(new TypeError(`cannot fetch https://u:${PASSWORD}@host`));
    await assert.rejects(
      serviceRequest({ serviceKey: KEY, fetcher }, { operation: "Seed x", url: URL_BASE }),
      (error) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, "Seed x failed: no response");
        assert.equal(error.cause, undefined);
        return true;
      },
    );
  });

  void it("sweeps stranded @example.test users and keeps every other account", async (t) => {
    const roster = clinicianRoster();
    const [first, ...rest] = roster;
    const live = [
      { id: "stranded", email: "e2e@example.test" },
      { id: "kept", email: "admin@mock.com" },
      { id: "first", email: first.email },
    ];
    const { fetcher, sent } = api(
      [200, { users: live }],
      [200, { users: live }],
      [200, {}],
      ...rest.map((c, i) => [200, { id: `c${String(i)}`, email: c.email }] as const),
    );
    t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) =>
      fetcher(url, init),
    );
    const plan = await planAccounts(TARGET, roster);
    assert.deepEqual(plan.stranded, ["e2e@example.test"]);
    assert.deepEqual(
      plan.missing,
      rest.map((c) => c.email),
    );
    const clinicians = await ensureAccounts(TARGET, roster);
    assert.equal(clinicians[String(first.key)], "first");
    assert.deepEqual(
      sent.filter(({ method }) => method === "DELETE").map(({ path }) => path),
      ["/auth/v1/admin/users/stranded"],
    );
    const created = sent.filter(({ method }) => method === "POST");
    assert.equal(created.length, rest.length);
    for (const { body } of created)
      assert.deepEqual(asJsonObject(body)?.app_metadata, { role: "staff" });
  });
});

void describe("fixture targets", () => {
  const SEED_ENV = {
    SUPABASE_URL: URL_BASE,
    SUPABASE_SERVICE_ROLE_KEY: KEY,
    PORTAL_SEED_ADMIN_EMAIL: "admin@mock.com",
    PORTAL_SEED_ADMIN_PASSWORD: PASSWORD,
    SUPABASE_PROJECT_REF_PROD: PROD_REF,
    SUPABASE_URL_PROD: PROD_URL,
  };

  void it("accepts only a bare HTTP origin and never repeats the value", () => {
    assert.equal(safeOrigin(`${URL_BASE}/`).origin, URL_BASE);
    for (const value of [
      `https://u:${PASSWORD}@host`,
      `https://host/${PASSWORD}`,
      `https://host?k=${PASSWORD}`,
      `https://host#${PASSWORD}`,
      `ftp://${PASSWORD}`,
      PASSWORD,
    ])
      assert.ok(!messageOf(() => safeOrigin(value)).includes(PASSWORD));
  });

  void it("seed-portal local takes loopback only", () => {
    const local = (url: string) =>
      seedPortalConfig("local", { ...SEED_ENV, NEXT_PUBLIC_SUPABASE_URL: url }).url;
    for (const url of ["http://127.0.0.1:54321", "http://localhost:54321", "http://[::1]:54321"])
      assert.equal(local(url), url);
    for (const url of [URL_BASE, "http://localhost.evil.test", "http://localhost:x@evil.test"])
      assert.throws(() => local(url));
  });

  void it("seed-portal branch refuses the project named as Production", () => {
    assert.deepEqual(seedPortalConfig("branch", SEED_ENV), {
      url: URL_BASE,
      serviceKey: KEY,
      email: "admin@mock.com",
      password: PASSWORD,
    });
    const refused = [
      { SUPABASE_URL: PROD_URL },
      { SUPABASE_URL: PROD_URL, SUPABASE_URL_PROD: undefined },
      { SUPABASE_URL: PROD_URL, SUPABASE_PROJECT_REF_PROD: undefined },
      { SUPABASE_BRANCH_PROJECT_REF: PROD_REF },
    ];
    for (const extra of refused)
      assert.throws(
        () => seedPortalConfig("branch", { ...SEED_ENV, ...extra }),
        /Refusing Production target/,
      );
  });

  void it("seed-portal prod reads only the Production variables", () => {
    assert.throws(
      () => seedPortalConfig("prod", { ...SEED_ENV, SUPABASE_URL_PROD: undefined }),
      /SUPABASE_PROD_URL or SUPABASE_URL_PROD/,
    );
    assert.throws(() => seedPortalConfig("prod", SEED_ENV), /SUPABASE_PROD_SERVICE_ROLE_KEY/);
    const keyed = { ...SEED_ENV, SUPABASE_PROD_SERVICE_ROLE_KEY: "prod-key" };
    assert.throws(() => seedPortalConfig("prod", keyed), /PORTAL_PROD_ADMIN_EMAIL/);
    assert.throws(
      () => seedPortalConfig("prod", { ...keyed, PORTAL_PROD_ADMIN_EMAIL: "a@mock.com" }),
      /PORTAL_PROD_ADMIN_PASSWORD/,
    );
  });

  void it("seed-portal prints its usage under plain node", () => {
    const script = fileURLToPath(new URL("../../../scripts/seed-portal.mjs", import.meta.url));
    const run = spawnSync(process.execPath, [script, "--target", "invalid"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, NODE_ENV: "test" },
    });
    assert.equal(run.status, 1);
    assert.match(
      run.stderr,
      /^Usage: node scripts\/seed-portal\.mjs --target local\|branch\|prod$/m,
    );
  });

  const DEV_ENV = {
    NEXT_PUBLIC_SUPABASE_URL: URL_BASE,
    SUPABASE_SERVICE_ROLE_KEY: KEY,
    SUPABASE_BRANCH_PROJECT_REF: REF,
    SUPABASE_PREVIEW_BRANCH: "1",
    DEV_SEED_ALLOWED_PROJECT_REF: REF,
    SUPABASE_PROJECT_REF_PROD: PROD_REF,
    SUPABASE_URL_PROD: PROD_URL,
  };

  void it("dev-patients takes loopback or the allowlisted Preview Branch", () => {
    assert.deepEqual(resolveDevTarget(DEV_ENV), TARGET);
    assert.equal(
      resolveDevTarget({
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
        SUPABASE_SERVICE_ROLE_KEY: KEY,
      })?.kind,
      "local",
    );
    const refused = [
      { NEXT_PUBLIC_SUPABASE_URL: PROD_URL },
      { SUPABASE_BRANCH_PROJECT_REF: PROD_REF },
      { SUPABASE_URL: PROD_URL },
      { SUPABASE_PREVIEW_BRANCH: "0" },
      { DEV_SEED_ALLOWED_PROJECT_REF: undefined },
      { SUPABASE_PROJECT_REF_PROD: undefined },
      { SUPABASE_URL_PROD: undefined },
    ];
    for (const extra of refused) assert.throws(() => resolveDevTarget({ ...DEV_ENV, ...extra }));
  });

  void it("dev-patients writes need confirmation, a ready Preview, and no CI", () => {
    const ready = { confirmTarget: REF, sharedPreviewReady: true };
    assert.doesNotThrow(() => {
      assertWriteIntent(TARGET, ready, {});
    });
    for (const [options, env] of [
      [ready, { CI: "true" }],
      [{ ...ready, confirmTarget: "local" }, {}],
      [{ ...ready, sharedPreviewReady: false }, {}],
    ] as const)
      assert.throws(() => {
        assertWriteIntent(TARGET, options, env);
      });
    assert.equal(loopbackOrigin("http://localhost:3000"), "http://localhost:3000");
    assert.throws(() => loopbackOrigin(URL_BASE), /loopback origin/);
  });

  void it("demo-data takes the Preview Branch's own database, in session mode", () => {
    const pooler = (ref: string) =>
      `postgres://postgres.${ref}:${PASSWORD}@aws-0-us-east-2.pooler.supabase.com:6543/postgres`;
    const env = (url: string) => ({ SUPABASE_PREVIEW_BRANCH: "1", POSTGRES_URL: url });
    assert.equal(branchDatabaseUrl(TARGET, env(pooler(REF))), pooler(REF).replace("6543", "5432"));
    for (const run of [
      () => branchDatabaseUrl(TARGET, env(pooler(PROD_REF))),
      () => branchDatabaseUrl(TARGET, { POSTGRES_URL: pooler(REF) }),
      () => branchDatabaseUrl({ ...TARGET, kind: "local" }, env(pooler(REF))),
      () => branchDatabaseUrl(TARGET, env(`${pooler(REF)}?sslmode=disable`)),
    ])
      assert.ok(!messageOf(run).includes(PASSWORD));
  });
});

/** A repeatable stand-in for Math.random that reaches every hundredth before repeating one. */
function steps() {
  let step = 0;
  return () => {
    step = (step + 37) % 100;
    return step / 100;
  };
}

void describe("fictional data", () => {
  void it("recognizes the reserved phone block, mock.com, and stranded test users", () => {
    assert.equal(fictionalPhone("813", 7), "8135550107");
    assert.equal(isFictionalPhone("7275550199"), true);
    assert.equal(isFictionalPhone("8135550100", "813"), true);
    for (const phone of ["8135550200", "81355501000", "813-555-0100", "8135640315"])
      assert.equal(isFictionalPhone(phone), false);
    assert.equal(isFictionalPhone("7275550100", "813"), false);
    assert.deepEqual(
      ["a@mock.com", "a@notmock.com", "a@mock.com.test"].map((email) => isMockEmail(email)),
      [true, false, false],
    );
    assert.equal(isStrandedTestEmail("a@example.test"), true);
    assert.equal(isStrandedTestEmail(undefined), false);
  });

  void it("demo-data still refuses a real-looking phone or email", () => {
    const data = generateDemoData({
      seed: "fixtures-test",
      now: NOW,
      profile: "full",
      staff: {
        operator: { id: "00000000-0000-4000-8000-000000000000", email: "desk@mock.com" },
        clinicians: Object.fromEntries(
          clinicianRoster().map((c, i) => [
            String(c.key),
            `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
          ]),
        ),
      },
    });
    assert.deepEqual(checkDemoData(data), []);
    const [patient] = data.rows.patients;
    patient.phone = "8135640315";
    patient.email = "someone@gmail.com";
    const problems = checkDemoData(data).join("\n");
    assert.match(problems, /outside 555-0100/);
    assert.match(problems, /gmail|mock\.com/);
  });

  void it("dev-patients replaces only /seed rows with its own names, emails and 813 phones", () => {
    const { requests } = generatePatients(countsFromEnv({}), new Date(NOW), steps());
    const empty = {
      request_events: [],
      request_transitions: [],
      request_command_receipts: [],
      notification_outbox: [],
      staff_request_receipts: [],
      patient_request_links: [],
      appointments: [],
      audit_log: [],
    };
    const patientRow = { ...requests[0], id: "real", source_path: "/en/appointment" };
    const snapshot = { ...empty, requests: [...requests, patientRow] };
    assert.equal(PATIENT_NAMES.length, 50);
    assert.ok(requests.every((row) => row.source_path === SEED_SOURCE_PATH));
    assert.deepEqual(seedRows(snapshot), requests);
    assert.deepEqual(scopeBlockers(snapshot), []);
    for (const change of [
      { phone: "7275550100" },
      { email: "someone@mock.com" },
      { name: "Someone Else" },
    ])
      assert.match(
        scopeBlockers({ ...empty, requests: [{ ...requests[0], ...change }] }).join(),
        /provenance mismatch/,
      );
    assert.match(scopeBlockers(snapshot, ["real"]).join(), /provenance mismatch/);
  });
});
