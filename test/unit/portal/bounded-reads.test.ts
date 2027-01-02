import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { boundedFetch, isReadRequest } from "@/platform/http/bounded-reads";
import { MedplumConnection } from "@/platform/medplum/connection";
import { MedplumFailure } from "@/platform/medplum/failure";

const SERVER = "https://medplum.example.test/";
const URL_UNDER_TEST = `${SERVER}fhir/R4/Task/1/_history`;
const SEARCH = `${SERVER}fhir/R4/Task/_search`;
const COMMIT = `${SERVER}fhir/R4`;
const LONG_MS = 5000;

interface Call {
  readonly method: string;
  readonly deadline: boolean;
}
type Answer = "ok" | "hang" | "network" | number;

const realFetch = globalThis.fetch;
let calls: Call[] = [];
let answers: Answer[] = [];

/** Each call takes the next answer; the last one repeats. */
async function fakeFetch(_input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const signal = init?.signal ?? null;
  calls.push({ method: init?.method ?? "GET", deadline: signal !== null });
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
  return Response.json(
    { resourceType: "Bundle", type: "searchset" },
    { status: answer === "ok" ? 200 : answer },
  );
}

beforeEach(() => {
  calls = [];
  answers = ["ok"];
  globalThis.fetch = fakeFetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});

void describe("a call with a deadline", () => {
  const read = boundedFetch(LONG_MS, { send: async (...call) => fetch(...call) });
  const hasty = boundedFetch(20, { send: async (...call) => fetch(...call) });

  void it("answers a healthy read from one call", async () => {
    assert.equal((await read(URL_UNDER_TEST)).status, 200);
    assert.equal(calls.length, 1);
  });

  for (const method of ["GET", "HEAD"]) {
    for (const first of ["network", 502, 503, 504] as const) {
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

  void it("tries a search once more too, although it is a POST", async () => {
    answers = [503, "ok"];
    assert.equal((await read(SEARCH, { method: "POST" })).status, 200);
    assert.equal(calls.length, 2);
  });

  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    void it(`sends a ${method} that writes once, whatever becomes of it`, async () => {
      for (const answer of [503, "network"] as const) {
        calls = [];
        answers = [answer];
        await read(COMMIT, { method }).catch(() => null);
        assert.deepEqual(calls, [{ method, deadline: true }]);
      }
    });
  }

  void it("ends a write that hangs at a deadline of its own", async () => {
    answers = ["hang"];
    const write = boundedFetch(LONG_MS, {
      writeDeadlineMs: 20,
      send: async (...call) => fetch(...call),
    });
    await assert.rejects(write(COMMIT, { method: "POST" }), { name: "TimeoutError" });
    assert.equal(calls.length, 1);
  });

  void it("knows a search from everything else that is posted", () => {
    const post = { method: "POST" };
    assert.equal(isReadRequest(SEARCH, post), true);
    assert.equal(isReadRequest(new Request(SEARCH, post)), true);
    for (const url of [
      COMMIT,
      `${SERVER}fhir/R4/Task`,
      `${SERVER}fhir/R4/_search`,
      `${SERVER}fhir/R4/Task/_search/extra`,
      `${SERVER}admin/projects/1/invite?next=/fhir/R4/Task/_search`,
      "/fhir/R4/Task/_search",
    ]) {
      assert.equal(isReadRequest(url, post), false, url);
    }
  });

  void it("ends a read that hangs at the deadline, without a second try", async () => {
    answers = ["hang"];
    await assert.rejects(hasty(URL_UNDER_TEST), { name: "TimeoutError" });
    assert.equal(calls.length, 1);
  });

  void it("counts the wait and the second try against the same deadline", async () => {
    answers = [503, "ok"];
    await assert.rejects(hasty(URL_UNDER_TEST), { name: "TimeoutError" });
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

void describe("a connection to the server", () => {
  const connection = () => new MedplumConnection({ baseUrl: SERVER, accessToken: "a-token" });

  void it("leaves no retry of a commit to the library", async () => {
    for (const answer of [503, "network", 429] as const) {
      calls = [];
      answers = [answer];
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await assert.rejects(
        connection().postBundle({ resourceType: "Bundle", type: "transaction", entry: [] }),
      );
      assert.equal(calls.length, 1, `a commit answered ${answer} was sent again`);
    }
  });

  void it("asks again once for a search, and says what it was refused with", async () => {
    answers = [503];
    await assert.rejects(connection().postSearch("Task", new URLSearchParams()));
    assert.equal(calls.length, 2);
  });

  void it("prints no part of an answer it cannot read", async () => {
    const printed: unknown[] = [];
    for (const method of ["log", "warn", "error"] as const) {
      mock.method(console, method, (...parts: readonly unknown[]) => printed.push(...parts));
    }
    globalThis.fetch = async () =>
      Promise.resolve(
        new Response('{"name": "Maria Delgado"', {
          headers: { "content-type": "application/json" },
        }),
      );
    await assert.rejects(connection().postSearch("Task", new URLSearchParams()), MedplumFailure);
    assert.deepEqual(printed, []);
  });
});
