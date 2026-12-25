import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { serviceClient } from "@/platform/database/service-client";
import { boundedAuthFetch, boundedReadFetch } from "@/platform/http/bounded-reads";

const URL_UNDER_TEST = "https://outage-test.supabase.co/rest/v1/thing";
const LONG_MS = 5000;

interface Call {
  readonly method: string;
  readonly signal: AbortSignal | null;
}
type Answer = "ok" | "hang" | "network" | number;

const realFetch = globalThis.fetch;
let calls: Call[] = [];
let answers: Answer[] = [];

/** Each call takes the next answer; the last one repeats. */
async function fakeFetch(_input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const signal = init?.signal ?? null;
  calls.push({ method: init?.method ?? "GET", signal });
  signal?.throwIfAborted();
  const answer = (answers.length > 1 ? answers.shift() : answers[0]) ?? "ok";
  if (answer === "network") throw new TypeError("fetch failed");
  if (answer === "hang") {
    return new Promise((_resolve, reject) => {
      // A deadline's timer does not keep Node running; a real call's open socket does.
      const socket = setInterval(() => undefined, LONG_MS);
      signal?.addEventListener("abort", () => {
        clearInterval(socket);
        reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
      });
    });
  }
  return Response.json([], { status: answer === "ok" ? 200 : answer });
}

beforeEach(() => {
  calls = [];
  answers = ["ok"];
  globalThis.fetch = fakeFetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://outage-test.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-key";
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

void describe("boundedReadFetch", () => {
  const read = boundedReadFetch(LONG_MS);

  void it("answers a healthy read from one call", async () => {
    assert.equal((await read(URL_UNDER_TEST)).status, 200);
    assert.equal(calls.length, 1);
  });

  for (const method of ["GET", "HEAD"]) {
    for (const first of ["network", 503, 520] as const) {
      void it(`tries a ${method} once more after ${first}`, async () => {
        answers = [first, "ok"];
        assert.equal((await read(URL_UNDER_TEST, { method })).status, 200);
        assert.equal(calls.length, 2);
      });
    }
  }

  void it("gives up after the second failure", async () => {
    answers = [503];
    assert.equal((await read(URL_UNDER_TEST)).status, 503);
    assert.equal(calls.length, 2);

    calls = [];
    answers = ["network"];
    await assert.rejects(read(URL_UNDER_TEST), TypeError);
    assert.equal(calls.length, 2);
  });

  for (const status of [400, 401, 403, 404, 500]) {
    void it(`does not repeat a read that was answered ${status}`, async () => {
      answers = [status];
      assert.equal((await read(URL_UNDER_TEST)).status, status);
      assert.equal(calls.length, 1);
    });
  }

  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    void it(`sends a ${method} once, with no deadline of its own`, async () => {
      for (const answer of [503, "network"] as const) {
        calls = [];
        answers = [answer];
        await read(URL_UNDER_TEST, { method }).catch(() => null);
        assert.deepEqual(calls, [{ method, signal: null }]);
      }
    });
  }

  void it("hands a write the caller's own signal, unchanged", async () => {
    const { signal } = new AbortController();
    await read(URL_UNDER_TEST, { method: "POST", signal });
    assert.equal(calls[0].signal, signal);
  });

  void it("ends a read that hangs at the deadline, without a second try", async () => {
    answers = ["hang"];
    await assert.rejects(boundedReadFetch(20)(URL_UNDER_TEST), { name: "TimeoutError" });
    assert.equal(calls.length, 1);
  });

  void it("counts the wait and the second try against the same deadline", async () => {
    answers = [503, "ok"];
    await assert.rejects(boundedReadFetch(20)(URL_UNDER_TEST), { name: "TimeoutError" });
  });

  void it("stops when the caller aborts, during the call and between tries", async () => {
    for (const answer of ["hang", 503] as const) {
      calls = [];
      answers = [answer, "ok"];
      const controller = new AbortController();
      const reading = read(URL_UNDER_TEST, { signal: controller.signal });
      setTimeout(() => {
        controller.abort();
      }, 20);
      await assert.rejects(reading, { name: "AbortError" });
    }
  });
});

void describe("serviceClient", () => {
  void it("leaves no retry to the library", async () => {
    answers = [503];
    const { error } = await serviceClient().from("requests").select("id");
    assert.notEqual(error, null);
    assert.equal(calls.length, 2);
  });

  void it("sends a failed insert or command once, with only the caller's signal", async () => {
    answers = [503];
    await serviceClient().from("requests").insert({});
    assert.deepEqual(calls, [{ method: "POST", signal: null }]);

    calls = [];
    const { signal } = new AbortController();
    await serviceClient().rpc("portal_command").abortSignal(signal);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].signal, signal);
  });
});

void describe("boundedAuthFetch", () => {
  const REFRESH_URL = "https://outage-test.supabase.co/auth/v1/token?grant_type=refresh_token";
  const PASSWORD_URL = "https://outage-test.supabase.co/auth/v1/token?grant_type=password";

  void it("fails fast as 408 when refresh_token gets 503, drops, or hangs", async () => {
    for (const answer of [503, "network", "hang"] as const) {
      calls = [];
      answers = [answer];
      const response = await boundedAuthFetch(20)(REFRESH_URL, { method: "POST" });
      assert.equal(response.status, 408);
      assert.equal(calls.length, 1);
    }
  });

  void it("leaves 400 refresh refusals and password sign-in untouched", async () => {
    answers = [400];
    assert.equal((await boundedAuthFetch(LONG_MS)(REFRESH_URL, { method: "POST" })).status, 400);

    calls = [];
    answers = [503];
    assert.equal((await boundedAuthFetch(LONG_MS)(PASSWORD_URL, { method: "POST" })).status, 503);
    assert.deepEqual(calls, [{ method: "POST", signal: null }]);
  });
});
