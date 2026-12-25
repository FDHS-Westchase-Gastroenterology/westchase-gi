import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { setImmediate as settled } from "node:timers/promises";

import { startTransition } from "react";

import { readAfterRest, readWhileLive } from "@/design/live-read";

/** What a read answers with: an object, as every action's outcome is. */
interface Answer {
  readonly text: string;
}
const ANSWER: Answer = { text: "answer" };
const LATE: Answer = { text: "late" };

/** A read held open until the test answers it, and what landed. */
function heldRead() {
  const { promise, resolve, reject } = Promise.withResolvers<Answer>();
  const landed: (Answer | null)[] = [];
  const read = mock.fn(async (_input: string) => promise);
  const land = (answer: Answer | null) => {
    landed.push(answer);
  };
  return { read, land, landed, resolve, reject };
}

/** The effect body the helper replaced, as each call site wrote it out. */
function writtenOut(
  read: (input: string) => Promise<Answer>,
  input: string,
  land: (answer: Answer | null) => void,
): () => void {
  let live = true;
  startTransition(async () => {
    try {
      const answer = await read(input);
      if (!live) return;
      land(answer);
    } catch {
      if (live) land(null);
    }
  });
  return () => {
    live = false;
  };
}

/* Microtask turns counted from `start`, and only `TURNS` of them: a counter that never stopped
   would keep the event loop from ever reaching the next task. */
const TURNS = 32;

function turnCounter() {
  let turns = 0;
  const next = () => {
    turns += 1;
    if (turns < TURNS) queueMicrotask(next);
  };
  return {
    start() {
      queueMicrotask(next);
    },
    turns: () => turns,
  };
}

void describe("a read an effect asks for", () => {
  void it("starts before the effect returns, with its input, and lands its answer", async () => {
    const { read, land, landed, resolve } = heldRead();
    readWhileLive(read, "input", land);
    assert.deepEqual(
      read.mock.calls.map((call) => call.arguments),
      [["input"]],
    );
    resolve(ANSWER);
    await settled();
    assert.deepEqual(landed, [ANSWER]);
  });

  void it("lands null when the read throws", async () => {
    const { read, land, landed, reject } = heldRead();
    readWhileLive(read, "input", land);
    reject(new Error("offline"));
    await settled();
    assert.deepEqual(landed, [null]);
  });

  void it("lands null after an answer the landing throws on", async () => {
    const { read, resolve } = heldRead();
    const landed: (Answer | null)[] = [];
    readWhileLive(read, "input", (answer) => {
      landed.push(answer);
      if (answer !== null) throw new Error("not an answer this screen can show");
    });
    resolve(ANSWER);
    await settled();
    assert.deepEqual(landed, [ANSWER, null]);
  });

  void it("lands nothing after its cleanup, whether the read answers or throws", async () => {
    const answered = heldRead();
    const threw = heldRead();
    readWhileLive(answered.read, "input", answered.land)();
    readWhileLive(threw.read, "input", threw.land)();
    answered.resolve(LATE);
    threw.reject(new Error("offline"));
    await settled();
    assert.deepEqual([...answered.landed, ...threw.landed], []);
  });

  /* A call site that moved onto the helper must not see its answer any later than it did: a
     cleanup that runs in the turns between would drop an answer the written-out effect showed. */
  for (const outcome of ["answers", "throws"] as const) {
    void it(`lands in the same turn as the effect written out, when the read ${outcome}`, async () => {
      const { promise, resolve, reject } = Promise.withResolvers<Answer>();
      const read = async (_input: string) => promise;
      const counter = turnCounter();
      const landedAt: { writtenOut?: number; helper?: number } = {};
      writtenOut(read, "input", () => {
        landedAt.writtenOut = counter.turns();
      });
      readWhileLive(read, "input", () => {
        landedAt.helper = counter.turns();
      });
      await settled();
      if (outcome === "answers") resolve(ANSWER);
      else reject(new Error("offline"));
      counter.start();
      await settled();
      assert.ok(landedAt.writtenOut !== undefined && landedAt.writtenOut < TURNS);
      assert.equal(landedAt.helper, landedAt.writtenOut);
    });
  }
});

void describe("a read that waits for a rest", () => {
  /* The helper asks the browser's `window` for its timer. */
  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout"] });
    Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
  });
  afterEach(() => {
    mock.timers.reset();
    Reflect.deleteProperty(globalThis, "window");
  });

  void it("starts nothing before the wait is over, then lands its answer", async () => {
    const { read, land, landed, resolve } = heldRead();
    readAfterRest(250, read, "input", land);
    mock.timers.tick(249);
    assert.equal(read.mock.callCount(), 0);
    mock.timers.tick(1);
    assert.deepEqual(
      read.mock.calls.map((call) => call.arguments),
      [["input"]],
    );
    resolve(ANSWER);
    await settled();
    assert.deepEqual(landed, [ANSWER]);
  });

  void it("starts nothing when it is cleaned up during the wait", () => {
    const { read, land } = heldRead();
    readAfterRest(250, read, "input", land)();
    mock.timers.tick(1000);
    assert.equal(read.mock.callCount(), 0);
  });

  void it("lands nothing when it is cleaned up while the read is in flight", async () => {
    const { read, land, landed, resolve } = heldRead();
    const cleanUp = readAfterRest(250, read, "input", land);
    mock.timers.tick(250);
    cleanUp();
    resolve(LATE);
    await settled();
    assert.deepEqual(landed, []);
  });
});
