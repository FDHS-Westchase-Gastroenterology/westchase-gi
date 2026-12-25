import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { setImmediate as settled } from "node:timers/promises";

import { readAfterRest, readWhileLive } from "@/design/live-read";

/** A read held open until the test answers it, and what landed. */
function heldRead() {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const landed: (string | null)[] = [];
  const read = mock.fn(async () => promise);
  const land = (answer: string | null) => {
    landed.push(answer);
  };
  return { read, land, landed, resolve, reject };
}

void describe("a read an effect asks for", () => {
  void it("starts before the effect returns, and lands its answer", async () => {
    const { read, land, landed, resolve } = heldRead();
    readWhileLive(read, land);
    assert.equal(read.mock.callCount(), 1);
    resolve("answer");
    await settled();
    assert.deepEqual(landed, ["answer"]);
  });

  void it("lands null when the read throws", async () => {
    const { read, land, landed, reject } = heldRead();
    readWhileLive(read, land);
    reject(new Error("offline"));
    await settled();
    assert.deepEqual(landed, [null]);
  });

  void it("lands nothing after its cleanup, whether the read answers or throws", async () => {
    const answered = heldRead();
    const threw = heldRead();
    readWhileLive(answered.read, answered.land)();
    readWhileLive(threw.read, threw.land)();
    answered.resolve("late");
    threw.reject(new Error("offline"));
    await settled();
    assert.deepEqual([...answered.landed, ...threw.landed], []);
  });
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
    readAfterRest(250, read, land);
    mock.timers.tick(249);
    assert.equal(read.mock.callCount(), 0);
    mock.timers.tick(1);
    assert.equal(read.mock.callCount(), 1);
    resolve("answer");
    await settled();
    assert.deepEqual(landed, ["answer"]);
  });

  void it("starts nothing when it is cleaned up during the wait", () => {
    const { read, land } = heldRead();
    readAfterRest(250, read, land)();
    mock.timers.tick(1000);
    assert.equal(read.mock.callCount(), 0);
  });

  void it("lands nothing when it is cleaned up while the read is in flight", async () => {
    const { read, land, landed, resolve } = heldRead();
    const cleanUp = readAfterRest(250, read, land);
    mock.timers.tick(250);
    cleanUp();
    resolve("late");
    await settled();
    assert.deepEqual(landed, []);
  });
});
