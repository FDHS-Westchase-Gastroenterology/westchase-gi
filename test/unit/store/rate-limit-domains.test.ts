/* Every rate limit counts in one table, so each must keep its own HMAC domain, subject and window:
   a changed digest silently resets every caller's count, and a shared one mixes them. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { sendTest } from "@/domains/notifications/server/recipients";
import { processIntake } from "@/domains/requests/server/intake";
import { processTelemetry } from "@/domains/telemetry/server/telemetry";
import { table } from "@/platform/store/stores";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";
import { formWith, listRecipients } from "../../support/requests";
import { silence } from "../../support/tables";

const KEY = "fictional-rate-limit-key";
const NOW = Date.parse("2027-01-04T15:00:00Z");
const PROXIED = new Headers({ "x-forwarded-for": "198.51.100.7, 2001:DB8::A" });
const EVENT = { event: "page_view", routeTemplate: "/about", locale: "en", deviceClass: "mobile" };

const LIMITS = [
  {
    name: "intake",
    domain: "wgi:intake-rate-limit:client:v1",
    limit: 5,
    log: "[intake] rate-limit claim failed",
    run: async (headers: Headers) =>
      (await processIntake(formWith(), headers, false, () => undefined)).status,
  },
  {
    name: "telemetry",
    domain: "wgi:telemetry-rate-limit:client:v1",
    limit: 300,
    log: "[telemetry] rate-limit claim failed",
    run: async (headers: Headers) => (await processTelemetry(EVENT, headers)).status,
  },
] as const;

/** The ten-minute window everything here happens in. */
const WINDOW = Math.floor(NOW / 1000 / 600);

const bucketOf = (domain: string, subject: string) => ({
  bucketKey: `${createHmac("sha256", KEY).update(`${domain}\0`).update(subject).digest("hex")}:600:${WINDOW}`,
});

/** As if this caller had used up a limit already. */
const useUp = async (domain: string, subject: string, limit: number) =>
  table("rateLimits").add(bucketOf(domain, subject), limit, { expiresAt: NOW });

const countOf = async (domain: string, subject: string) =>
  (await table("rateLimits").get(bucketOf(domain, subject)))?.count;

void describe("the rate limits", () => {
  let medplum: TestMedplum;
  let logged: unknown[][];

  beforeEach(async () => {
    medplum = await startMedplum();
    process.env.RATE_LIMIT_HMAC_KEY = KEY;
    delete process.env.TRUSTED_PROXY_HOPS;
    logged = [];
    mock.timers.enable({ apis: ["Date"], now: NOW });
    mock.method(console, "error", (...line: unknown[]) => logged.push(line));
  });
  afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
  });

  for (const { name, domain, limit, log, run } of LIMITS) {
    void it(`${name} counts by the proxy's address, lower-cased, in its own domain`, async () => {
      await useUp(domain, "2001:db8::a", limit);
      await useUp(domain, "missing", limit);
      assert.equal(await run(PROXIED), 429);
      assert.equal(await run(new Headers()), 429);
      assert.deepEqual(
        [await countOf(domain, "2001:db8::a"), await countOf(domain, "missing")],
        [limit + 1, limit + 1],
      );
      assert.deepEqual(logged, []);
    });

    void it(`${name} refuses when it cannot count, and logs only a code`, async () => {
      silence("rateLimits");
      assert.equal(await run(PROXIED), 503);
      assert.deepEqual(logged, [[log, { code: "store_unavailable" }]]);
    });
  }

  void it("counts test notifications by the administrator's id, and says why it stopped", async () => {
    const domain = "wgi:notification-test-rate-limit:actor:v1";
    const { id } = await medplum.staff("admin", "Alex Example");
    const admin = { id, email: "alex.example@mock.com", role: "admin" } as const;
    await listRecipients(medplum, [{ email: "desk@mock.com" }]);
    await useUp(domain, id, 3);
    const limited = await sendTest(admin);
    assert.equal(limited.ok ? null : limited.code, "limit");
    assert.equal(await countOf(domain, id), 4);

    silence("rateLimits");
    const unavailable = await sendTest(admin);
    assert.equal(unavailable.ok ? null : unavailable.code, "unavailable");
  });

  void it("adds an event to its day's total, and keeps nothing else", async () => {
    // Still the day before in Florida.
    mock.timers.setTime(Date.parse("2027-01-05T02:00:00Z"));
    assert.equal((await processTelemetry(EVENT, PROXIED)).status, 204);
    assert.equal((await processTelemetry(EVENT, PROXIED)).status, 204);
    assert.deepEqual(await table("telemetry").list(""), [
      { dayBucket: "2027-01-04", metricKey: "page_view#/about#en#mobile", count: 2, ...EVENT },
    ]);
    const unknown = { ...EVENT, routeTemplate: "/patients/pat-example" };
    assert.equal((await processTelemetry(unknown, PROXIED)).status, 400);

    silence("telemetry");
    assert.equal((await processTelemetry(EVENT, PROXIED)).status, 503);
    assert.deepEqual(logged, [
      ["[telemetry] analytics event record failed", { code: "store_unavailable" }],
    ]);
  });
});
