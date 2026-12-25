/* The three rate limits share one bucket table (`portal_check_intake_rate_limit`), so each must
   keep its own HMAC domain, subject and window: a changed digest silently resets every caller's
   count, and a shared one mixes them. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";

import { z } from "zod";

import { sendTest } from "@/domains/notifications/server/recipients";
import { processIntake } from "@/domains/requests/server/intake";
import { processTelemetry } from "@/domains/telemetry/server/telemetry";

const KEY = "test-service-key";
const REFUSED = { code: "XX000", message: "refused", details: null, hint: null };
const saved = { env: { ...process.env }, fetch: globalThis.fetch, error: console.error };
const claimSchema = z.strictObject({
  p_client_hash: z.string(),
  p_limit: z.number(),
  p_window_seconds: z.number(),
});
let claims: z.infer<typeof claimSchema>[];
let logged: unknown[][];
let claimReply: () => Response;

beforeEach(() => {
  claims = [];
  logged = [];
  claimReply = () => Response.json(false);
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SERVICE_ROLE_KEY: KEY,
    PORTAL_BASE_URL: "http://localhost:3100",
  });
  delete process.env.VERCEL;
  delete process.env.TRUSTED_PROXY_HOPS;
  console.error = (...args) => {
    logged.push(args);
  };
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname === "/rest/v1/rpc/portal_check_intake_rate_limit") {
      claims.push(claimSchema.parse(await request.json()));
      return claimReply();
    }
    if (pathname === "/rest/v1/notification_recipients")
      return Response.json([{ id: "1", email: "desk@mock.com" }]);
    throw new Error(`unexpected ${pathname}`);
  };
});

afterEach(() => {
  process.env = { ...saved.env };
  globalThis.fetch = saved.fetch;
  console.error = saved.error;
});

const digest = (domain: string, subject: string) =>
  createHmac("sha256", KEY).update(`${domain}\0`).update(subject).digest("hex");

const PROXIED = new Headers({ "x-forwarded-for": "198.51.100.7, 2001:DB8::A" });
const EVENT = {
  event: "page_view",
  routeTemplate: "/about",
  locale: "en",
  deviceClass: "mobile",
};
const REQUEST = {
  name: "Pat Example",
  phone: "813-555-0100",
  email: "pat@mock.com",
  location: "tampa",
  time: "morning",
  message: "",
  sourcePath: "/en/appointment",
  locale: "en",
};
const admin = { id: "Admin-1", email: "admin@mock.com", role: "admin" } as const;

const limits = [
  {
    name: "intake",
    domain: "wgi:intake-rate-limit:client:v1",
    limit: 5,
    log: "[intake] rate-limit claim failed",
    run: async (headers: Headers) => (await processIntake(REQUEST, headers)).status,
  },
  {
    name: "telemetry",
    domain: "wgi:telemetry-rate-limit:client:v1",
    limit: 300,
    log: "[telemetry] rate-limit claim failed",
    run: async (headers: Headers) => (await processTelemetry(EVENT, headers)).status,
  },
] as const;

for (const { name, domain, limit, log, run } of limits) {
  void test(`${name} counts by the proxy's address, lower-cased, in its own domain`, async () => {
    assert.equal(await run(PROXIED), 429);
    assert.equal(await run(new Headers()), 429);
    assert.deepEqual(
      claims,
      ["2001:db8::a", "missing"].map((subject) => ({
        p_client_hash: digest(domain, subject),
        p_limit: limit,
        p_window_seconds: 600,
      })),
    );
    assert.deepEqual(logged, []);
  });

  void test(`${name} refuses when the claim fails, and logs only a code`, async () => {
    claimReply = () => Response.json(REFUSED, { status: 500 });
    assert.equal(await run(PROXIED), 503);
    claimReply = () => Response.json("yes");
    assert.equal(await run(PROXIED), 503);
    assert.deepEqual(logged, [
      [log, { code: "XX000" }],
      [log, { code: "invalid_result" }],
    ]);
  });
}

void test("a test notification counts by the admin's id as given, and says why it stopped", async () => {
  const limited = await sendTest(admin);
  assert.equal(limited.ok ? null : limited.code, "limit");
  assert.deepEqual(claims, [
    {
      p_client_hash: digest("wgi:notification-test-rate-limit:actor:v1", "Admin-1"),
      p_limit: 3,
      p_window_seconds: 600,
    },
  ]);

  claimReply = () => Response.json(REFUSED, { status: 500 });
  const unavailable = await sendTest(admin);
  assert.equal(unavailable.ok ? null : unavailable.code, "unavailable");
  assert.deepEqual(logged, []);
});
