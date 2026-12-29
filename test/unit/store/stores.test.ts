import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { z } from "zod";

import {
  asJsonArray,
  asJsonBoolean,
  asJsonNumber,
  asJsonObject,
  asJsonString,
  readJsonBody,
} from "@/platform/json";
import { isRedeemable, issue, redeem } from "@/platform/store/confirmations";
import { memoryTable } from "@/platform/store/memory-table";
import { operationLedger } from "@/platform/store/operations";
import { claimRateLimit, clientAddress, gatePublicRateLimit } from "@/platform/store/rate-limits";
import { hashHandle, open, openJson, seal } from "@/platform/store/sealed";
import { countEvent } from "@/platform/store/telemetry";

import { preserveEnv } from "../../support/process";
import { SILENT } from "../../support/tables";

const NOW = Date.parse("2027-01-06T15:00:00Z");

preserveEnv();

beforeEach(() => {
  process.env.RATE_LIMIT_HMAC_KEY = "fictional-rate-limit-key";
  process.env.SESSION_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  delete process.env.SESSION_ENCRYPTION_RETIRED_KEYS;
  delete process.env.TRUSTED_PROXY_HOPS;
});

afterEach(() => {
  mock.restoreAll();
});

void describe("a rate limit", () => {
  const limit = { domain: "wgi:test:v1\0", limit: 2, windowSeconds: 600 };

  void it("allows so many uses in a window, for each caller", async () => {
    const buckets = memoryTable();
    const claim = async (who: string, now = NOW) => claimRateLimit(limit, who, { buckets, now });
    assert.deepEqual([await claim("a"), await claim("a"), await claim("a")], [true, true, false]);
    assert.equal(await claim("b"), true);
    assert.equal(await claim("a", NOW + 600_000), true);
    const other = { ...limit, domain: "wgi:other:v1\0" };
    assert.equal(await claimRateLimit(other, "a", { buckets, now: NOW }), true);
  });

  void it("stores no address, and lets every bucket expire", async () => {
    const buckets = memoryTable();
    await claimRateLimit(limit, "203.0.113.7", { buckets, now: NOW });
    const [bucket] = await buckets.list("");
    assert.doesNotMatch(JSON.stringify(bucket), /203\.0\.113\.7/u);
    assert.equal(bucket.expiresAt, NOW / 1000 + 1200);
  });

  void it("can't be checked while the store is silent", async () => {
    assert.equal(await claimRateLimit(limit, "a", { buckets: SILENT, now: NOW }), null);
  });

  void it("refuses a public caller when it can't be checked, and logs only a code", async () => {
    delete process.env.RATE_LIMIT_HMAC_KEY;
    const logged: unknown[] = [];
    const gate = await gatePublicRateLimit(limit, new Headers(), (...line) => {
      logged.push(line);
    });
    assert.deepEqual(gate, { ok: false, status: 503 });
    assert.deepEqual(logged, [["rate-limit claim failed", { code: "store_unavailable" }]]);
  });

  void it("counts the address our own proxy added, never one the client sent", () => {
    const headers = new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 3.3.3.3" });
    assert.equal(clientAddress(headers), "3.3.3.3");
    process.env.TRUSTED_PROXY_HOPS = "2";
    assert.equal(clientAddress(headers), "2.2.2.2");
    process.env.TRUSTED_PROXY_HOPS = "two";
    assert.throws(() => clientAddress(headers), /positive integer/u);
    assert.equal(clientAddress(new Headers()), null);
  });
});

void describe("a one-use secret", () => {
  const use = { purpose: "request-received", validSeconds: 900 } as const;

  void it("opens once, for its own purpose, while it is valid", async () => {
    const tokens = memoryTable();
    const at = (now: number) => ({ tokens, now });
    const secret = await issue(use, "en", at(NOW));
    assert.equal(await redeem("password-reset", secret, at(NOW)), null);
    assert.equal(await isRedeemable(use.purpose, secret, at(NOW)), true);
    assert.deepEqual(
      await Promise.all([
        redeem(use.purpose, secret, at(NOW)),
        redeem(use.purpose, secret, at(NOW)),
      ]),
      ["en", null],
    );
    assert.equal(await isRedeemable(use.purpose, secret, at(NOW)), false);
    const late = await issue(use, "en", at(NOW));
    assert.equal(await isRedeemable(use.purpose, late, at(NOW + 900_000)), false);
    assert.equal(await redeem(use.purpose, late, at(NOW + 900_000)), null);
  });

  void it("is kept as a hash, for an hour past its validity", async () => {
    const tokens = memoryTable();
    const secret = await issue(use, "en", { tokens, now: NOW });
    const [item] = await tokens.list("");
    assert.ok(!JSON.stringify(item).includes(secret));
    assert.equal(item.expiresAt, NOW / 1000 + 900 + 3600);
  });
});

void describe("sealed text", () => {
  void it("opens only for its owner, unaltered, with a key still held", () => {
    const sealed = seal("token", "session-1");
    assert.equal(open(sealed, "session-1"), "token");
    assert.equal(open(sealed, "session-2"), null);
    assert.equal(open(`${sealed.slice(0, -2)}AA`, "session-1"), null);
    assert.equal(open("not sealed", "session-1"), null);
    const first = process.env.SESSION_ENCRYPTION_KEY;
    process.env.SESSION_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    assert.equal(open(sealed, "session-1"), null);
    process.env.SESSION_ENCRYPTION_RETIRED_KEYS = first;
    assert.equal(open(sealed, "session-1"), "token");
  });

  void it("opens sealed JSON with schema checks and returns null on malformed or wrong-schema payloads", () => {
    const schema = z.object({ id: z.string(), count: z.number() });
    const good = seal(JSON.stringify({ id: "a", count: 2 }), "owner-1");
    assert.deepEqual(openJson(good, "owner-1", schema), { id: "a", count: 2 });
    assert.equal(openJson(42, "owner-1", schema), null);
    assert.equal(openJson(good, "owner-2", schema), null);
    assert.equal(openJson(`${good.slice(0, -2)}AA`, "owner-1", schema), null);
    // Authentic ciphertext whose JSON or shape does not match never throws.
    assert.equal(openJson(seal("{not-json", "owner-1"), "owner-1", schema), null);
    assert.equal(
      openJson(seal(JSON.stringify({ id: "a", count: "two" }), "owner-1"), "owner-1", schema),
      null,
    );
    process.env.SETUP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    const setup = seal(JSON.stringify({ id: "s", count: 1 }), "setup-1", "SETUP_ENCRYPTION");
    assert.equal(openJson(setup, "setup-1", schema), null);
    assert.deepEqual(openJson(setup, "setup-1", schema, "SETUP_ENCRYPTION"), { id: "s", count: 1 });
    assert.notEqual(hashHandle("session#", "abc"), hashHandle("setup#", "abc"));
  });
});

void describe("json helpers", () => {
  void it("narrows JSON values directly and handles malformed request bodies", async () => {
    assert.deepEqual(asJsonObject({ a: 1 }), { a: 1 });
    for (const nonObj of [null, undefined, [], "x", 1, true]) {
      assert.equal(asJsonObject(nonObj), null);
    }
    assert.equal(asJsonString("ok"), "ok");
    assert.equal(asJsonString(1), null);
    assert.equal(asJsonNumber(3), 3);
    assert.equal(asJsonNumber("3"), null);
    assert.equal(asJsonBoolean(false), false);
    assert.equal(asJsonBoolean(0), null);
    assert.deepEqual(asJsonArray([1, 2]), [1, 2]);
    assert.equal(asJsonArray({}), null);
    assert.deepEqual(
      await readJsonBody(new Request("http://example.test", { method: "POST", body: '{"a":1}' })),
      {
        a: 1,
      },
    );
    assert.equal(
      await readJsonBody(new Request("http://example.test", { method: "POST", body: "{bad" })),
      null,
    );
    assert.equal(
      await readJsonBody(new Request("http://example.test", { method: "POST", body: "" })),
      null,
    );
  });
});

void describe("the operation ledger", () => {
  void it("remembers a command until its outcome is proven", async () => {
    const items = memoryTable();
    let time = NOW;
    const ledger = operationLedger(
      () => items,
      () => time,
    );
    await ledger.begin({ handle: "h1", family: "schedule", member: "m1" });
    await ledger.begin({ handle: "h2", family: "requests", member: "public" });
    await ledger.leaveUnresolved("h1");
    await ledger.settle("h2");
    const left = { handle: "h1", family: "schedule", member: "m1" };
    assert.deepEqual(await ledger.list(), [{ ...left, issuedAt: NOW, unresolved: true }]);
    // The person who sent it tries again, and it is on its way from then on.
    time += 90_000;
    await ledger.begin(left);
    assert.deepEqual(await ledger.list(), [{ ...left, issuedAt: time, unresolved: false }]);
    assert.equal(await ledger.read("h2"), null);
  });
});

void describe("site totals", () => {
  void it("adds up fixed words by day and holds nothing else", async () => {
    const totals = memoryTable();
    const event = {
      event: "page_view",
      routeTemplate: "/[locale]/appointment",
      locale: "es",
      deviceClass: "mobile",
    };
    await countEvent(event, "2027-01-06", totals);
    await countEvent(event, "2027-01-06", totals);
    assert.deepEqual(await totals.list("2027-01-06"), [
      {
        ...event,
        dayBucket: "2027-01-06",
        metricKey: "page_view#/[locale]/appointment#es#mobile",
        count: 2,
      },
    ]);
  });
});
