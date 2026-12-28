import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { setImmediate as settled } from "node:timers/promises";

import { watchIdle } from "@/portal/parts/shell/idle-watch";

const MINUTE = 60_000;
const LIMIT = 30 * MINUTE;

const watches: (() => void)[] = [];

/** A tab of the portal, and what it did so far. */
function tab() {
  const page = new EventTarget();
  const did: string[] = [];
  const say = (what: string) => () => {
    did.push(what);
  };
  watches.push(
    watchIdle(page, LIMIT, {
      onWarn: say("warn"),
      onReturn: say("return"),
      onWorking: say("working"),
      onIdle: say("idle"),
    }),
  );
  return { did, touch: () => page.dispatchEvent(new Event("pointermove")) };
}

beforeEach(() => {
  mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.UTC(2027, 0, 4, 15) });
});
afterEach(() => {
  for (const stop of watches.splice(0)) stop();
  mock.timers.reset();
});

void describe("a screen nobody is using", () => {
  void it("warns two minutes before the limit, then ends once", () => {
    const { did } = tab();
    mock.timers.tick(28 * MINUTE - 5000);
    assert.deepEqual(did, []);
    mock.timers.tick(5000);
    assert.deepEqual(did, ["warn"]);
    mock.timers.tick(60 * MINUTE);
    assert.deepEqual(did, ["warn", "idle"]);
  });

  void it("stays for a person who comes back in time, and starts over", () => {
    const { did, touch } = tab();
    mock.timers.tick(29 * MINUTE);
    touch();
    assert.deepEqual(did, ["warn", "return"]);
    mock.timers.tick(27 * MINUTE);
    assert.ok(!did.includes("idle"));
    mock.timers.tick(3 * MINUTE);
    assert.equal(did.at(-1), "idle");
  });

  void it("ends at the first touch after a sleep that outlasted the limit", () => {
    const { did, touch } = tab();
    mock.timers.setTime(Date.now() + 45 * MINUTE);
    assert.deepEqual(did, []);
    touch();
    touch();
    assert.deepEqual(did, ["idle"]);
  });
});

void describe("a person at work", () => {
  void it("keeps the sign-in alive while nothing they do reaches the server", () => {
    const { did, touch } = tab();
    for (let minute = 0; minute < 60; minute += 1) {
      touch();
      mock.timers.tick(MINUTE);
    }
    // Twice within the limit, for as long as they work.
    assert.deepEqual(did, ["working", "working", "working", "working"]);
  });

  void it("counts for every tab they have open", async () => {
    const [used, other] = [tab(), tab()];
    mock.timers.tick(20 * MINUTE);
    used.touch();
    await settled();
    await settled();
    mock.timers.tick(20 * MINUTE);
    assert.ok(!other.did.includes("idle"));
    assert.ok(!other.did.includes("warn"));
  });

  void it("is no longer watched after the page is left", () => {
    const { did } = tab();
    for (const stop of watches.splice(0)) stop();
    mock.timers.tick(60 * MINUTE);
    assert.deepEqual(did, []);
  });
});
