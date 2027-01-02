import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { PortalUnavailableError } from "@/platform/session/availability";
import type { TokenPair } from "@/platform/session/identity-provider";
import { closeSession, openSession, readSession } from "@/platform/session/sessions";
import { memoryTable } from "@/platform/store/memory-table";
import type { Item, ItemTable } from "@/platform/store/table";

import { preserveEnv } from "../../support/process";

/* How long a sign-in lasts, and how its tokens are renewed, against an account system that counts
   what it is asked. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.parse("2027-03-01T14:00:00.000Z");
const MEMBER = "00000000-0000-4000-8000-000000000001";

const realFetch = globalThis.fetch;

preserveEnv();

void describe("a portal session", () => {
  let items: ItemTable;
  let time: number;
  let asked: string[];
  let answer: (path: string) => Promise<Response>;
  const now = () => time;

  /** Tokens that work for an hour from now. */
  const tokens = (generation: number): TokenPair => ({
    accessToken: `access-${generation}`,
    refreshToken: `refresh-${generation}`,
    accessExpiresAt: time + HOUR,
    memberId: MEMBER,
  });
  /** An answer whose hour starts at the test's own time. */
  const fresh = (generation: number) =>
    Response.json({
      access_token: `access-${generation}`,
      refresh_token: `refresh-${generation}`,
      expires_in: 3600 + Math.round((time - Date.now()) / 1000),
      profile: { reference: `Practitioner/${MEMBER}` },
    });
  const rows = async (): Promise<readonly Item[]> => items.list("session#");
  const start = async () => (await openSession(tokens(1), { items, now })).handle;
  const read = async (handle: string) => readSession(handle, { items, now });

  beforeEach(() => {
    process.env.SESSION_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString("base64");
    process.env.MEDPLUM_BASE_URL = "https://medplum.example.test/";
    delete process.env.SESSION_IDLE_MINUTES;
    delete process.env.SESSION_ABSOLUTE_HOURS;
    items = memoryTable();
    time = START;
    asked = [];
    answer = async () => Promise.resolve(fresh(2));
    globalThis.fetch = async (input, init) => {
      const { pathname } = new URL(new Request(input, init).url);
      asked.push(pathname);
      return answer(pathname);
    };
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  void it("keeps the handle and the tokens out of the table", async () => {
    const handle = await start();
    const text = JSON.stringify(await rows());
    assert.doesNotMatch(text, /access-1|refresh-1/u);
    assert.equal(text.includes(handle), false);
    assert.equal((await read(handle))?.accessToken, "access-1");
  });

  void it("ends after half an hour without a request, and not before", async () => {
    const handle = await start();
    time += 29 * MINUTE;
    assert.ok(await read(handle));
    time += 29 * MINUTE;
    assert.ok(await read(handle), "the last request counts");
    time += 31 * MINUTE;
    assert.equal(await read(handle), null);
  });

  void it("ends after twelve hours, however busy", async () => {
    const handle = await start();
    for (; time < START + 12 * HOUR - 20 * MINUTE; time += 20 * MINUTE) {
      answer = async () => Promise.resolve(fresh(time));
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.ok(await read(handle));
    }
    time = START + 12 * HOUR;
    assert.equal(await read(handle), null);
  });

  void it("takes shorter and longer limits from its environment, but not any length", async () => {
    process.env.SESSION_IDLE_MINUTES = "5";
    const handle = await start();
    time += 6 * MINUTE;
    assert.equal(await read(handle), null);
    process.env.SESSION_IDLE_MINUTES = "481";
    await assert.rejects(start(), /from 1 to 480/u);
    process.env.SESSION_IDLE_MINUTES = "30";
    process.env.SESSION_ABSOLUTE_HOURS = "never";
    await assert.rejects(start(), /from 1 to 24/u);
  });

  void it("renews its tokens once for all the requests that need them", async () => {
    process.env.SESSION_IDLE_MINUTES = "120";
    const handle = await start();
    time += HOUR - MINUTE / 2;
    const found = await Promise.all(Array.from({ length: 6 }, async () => read(handle)));
    assert.deepEqual(new Set(found.map((session) => session?.accessToken)), new Set(["access-2"]));
    assert.deepEqual(asked, ["/oauth2/token"]);
  });

  void it("ends when the account system no longer renews it", async () => {
    process.env.SESSION_IDLE_MINUTES = "120";
    const handle = await start();
    answer = async () => Promise.resolve(Response.json({ error: "invalid" }, { status: 400 }));
    time += HOUR;
    assert.equal(await read(handle), null);
    assert.deepEqual(await rows(), []);
  });

  void it("survives an outage while it is being renewed", async () => {
    process.env.SESSION_IDLE_MINUTES = "120";
    const handle = await start();
    answer = async () => Promise.reject(new TypeError("fetch failed"));
    time += HOUR;
    await assert.rejects(read(handle), PortalUnavailableError);
    answer = async () => Promise.resolve(fresh(2));
    time += MINUTE;
    assert.equal((await read(handle))?.accessToken, "access-2");
  });

  void it("cannot be opened with another session's item", async () => {
    const [mine, other] = [await start(), await start()];
    const [first, second] = await rows();
    const swapped = memoryTable();
    for (const [handle, item] of [
      [mine, second],
      [other, first],
    ] as const) {
      const { createHash } = await import("node:crypto");
      const sessionId = `session#${createHash("sha256").update(handle).digest("hex")}`;
      const { tokens: sealed } = [first, second].find((row) => row.sessionId !== sessionId) ?? item;
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await swapped.create({ sessionId }, { ...item, sessionId, tokens: sealed ?? "" });
    }
    assert.equal(await readSession(mine, { items: swapped, now }), null);
    assert.equal(await readSession(other, { items: swapped, now }), null);
  });

  void it("is over here even when the account system cannot be told", async () => {
    const handle = await start();
    answer = async () => Promise.reject(new TypeError("fetch failed"));
    await closeSession(handle, { items });
    assert.equal(await read(handle), null);
    assert.deepEqual(asked, ["/oauth2/logout"]);
  });
});
