import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, beforeEach, describe, it } from "node:test";
import type { TestContext } from "node:test";

import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import { attempt, call } from "@/platform/database/call";
import { openDatabase } from "@/platform/database/client";

const API = "https://unit-test.example.test";
const OTHER_API = "https://script.example.test";
const UNAVAILABLE = { ok: false, code: "unavailable" };
const reply = z.object({ ok: z.literal(true), days: z.number() });
const ACTOR = randomUUID();

const NAMES = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "POSTGRES_URL"] as const;
const saved = new Map(NAMES.map((name) => [name, process.env[name]]));

function restoreEnvironment() {
  for (const [name, value] of saved) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
}

/** Answers every request the Supabase client sends, and lists where each one went. */
function answerWith(t: TestContext, status: number, body: z.core.util.JSONType) {
  const requests: { url: string; body: string }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
    init.signal?.throwIfAborted();
    requests.push({ url: String(url), body: z.string().parse(init.body) });
    return Promise.resolve(Response.json(body, { status }));
  });
  return requests;
}

const settings = async (db?: Parameters<typeof call>[3]) =>
  call("portal_scheduling_settings", { p_actor_id: ACTOR }, reply, db);

void describe("call", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = API;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-service-role";
    Reflect.deleteProperty(process.env, "POSTGRES_URL");
  });
  after(restoreEnvironment);

  void it("answers with the reply its schema parsed", async (t) => {
    const requests = answerWith(t, 200, { ok: true, days: 5, extra: "dropped" });
    assert.deepEqual(await settings(), { ok: true, days: 5 });
    assert.deepEqual(requests, [
      {
        url: `${API}/rest/v1/rpc/portal_scheduling_settings`,
        body: JSON.stringify({ p_actor_id: ACTOR }),
      },
    ]);
  });

  void it("answers unavailable to a reply its schema refuses", async (t) => {
    answerWith(t, 200, { ok: true, days: "five" });
    assert.deepEqual(await settings(), UNAVAILABLE);
  });

  void it("answers unavailable to a database error, and says nothing about it", async (t) => {
    const log = t.mock.method(console, "error", () => undefined);
    answerWith(t, 409, {
      code: "23505",
      message: "Key (email)=(a@mock.com)",
      details: "",
      hint: "",
    });
    assert.deepEqual(await settings(), UNAVAILABLE);
    assert.equal(log.mock.callCount(), 0);
  });

  void it("gives up after 10 seconds", async (t) => {
    const timeout = t.mock.method(AbortSignal, "timeout", () => AbortSignal.abort());
    const requests = answerWith(t, 200, { ok: true, days: 5 });
    assert.deepEqual(await settings(), UNAVAILABLE);
    assert.deepEqual(
      timeout.mock.calls.map((made) => made.arguments),
      [[10_000]],
    );
    assert.deepEqual(requests, []);
  });

  void it("answers unavailable when the server names no database", async (t) => {
    const log = t.mock.method(console, "error", () => undefined);
    Reflect.deleteProperty(process.env, "NEXT_PUBLIC_SUPABASE_URL");
    assert.deepEqual(await settings(), UNAVAILABLE);
    assert.deepEqual(
      log.mock.calls.map((made) => made.arguments),
      [["[db] call failed", { function: "portal_scheduling_settings", error: "Error" }]],
    );
  });

  void it("reads Activity over the direct connection, never through Supabase", async (t) => {
    const log = t.mock.method(console, "error", () => undefined);
    const requests = answerWith(t, 200, { ok: true, days: 5 });
    assert.deepEqual(await call("portal_read_activity", { p_actor_id: ACTOR }, reply), UNAVAILABLE);
    assert.deepEqual(requests, []);
    assert.deepEqual(log.mock.calls[0]?.arguments, ["[db] POSTGRES_URL is not set"]);
  });

  void it("uses the Supabase client it is given", async (t) => {
    const requests = answerWith(t, 200, { ok: true, days: 5 });
    const db = createClient(OTHER_API, "script-key", { auth: { persistSession: false } });
    assert.deepEqual(await settings(db), { ok: true, days: 5 });
    assert.deepEqual(
      requests.map(({ url }) => new URL(url).origin),
      [OTHER_API],
    );
  });

  void it("uses the direct connection it is given", async (t) => {
    const requests = answerWith(t, 200, { ok: true, days: 5 });
    const db = openDatabase("postgresql://postgres@127.0.0.1:1/unused", undefined);
    try {
      assert.deepEqual(await settings(db), UNAVAILABLE);
      assert.deepEqual(requests, []);
    } finally {
      await db.close();
    }
  });
});

void describe("attempt", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = API;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-service-role";
  });
  after(restoreEnvironment);

  void it("keeps the SQLSTATE of a refusal, and none of its text", async (t) => {
    answerWith(t, 409, {
      code: "23505",
      message: "Key (email)=(a@mock.com)",
      details: "",
      hint: "",
    });
    assert.deepEqual(
      await attempt("portal_scheduling_settings", { p_actor_id: ACTOR }, z.string()),
      { ok: false, sqlstate: "23505" },
    );
  });

  void it("has no SQLSTATE for a reply its schema refuses", async (t) => {
    answerWith(t, 200, 7);
    assert.deepEqual(
      await attempt("portal_scheduling_settings", { p_actor_id: ACTOR }, z.string()),
      { ok: false, sqlstate: "" },
    );
  });
});
