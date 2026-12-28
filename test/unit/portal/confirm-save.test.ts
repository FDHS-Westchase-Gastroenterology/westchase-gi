import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { toast } from "@ui-sdk/react/toast";

import { CHECKING, confirmSave } from "@/portal/parts/shell/feedback/confirm-save";

type Outcome = { readonly ok: true; readonly id: string } | { ok: false; code: string };

const SAVED: Outcome = { ok: true, id: "visit" };
const PENDING: Outcome = { ok: false, code: "pending" };

/** A server action that gives these answers in turn; `null` is a request that never came back. */
function server(...answers: readonly (Outcome | null)[]) {
  const keys: string[] = [];
  const left = [...answers];
  const send = async (key: string): Promise<Outcome> => {
    keys.push(key);
    const answer = left.shift();
    await Promise.resolve();
    if (answer === undefined || answer === null) throw new Error("The connection was lost.");
    return answer;
  };
  return { send, keys };
}

/** Lets everything already answered run, then the next pause end. */
async function pass(ms: number) {
  for (let turn = 0; turn < 20; turn += 1) {
    // Each turn lets one more step of the same exchange finish.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await Promise.resolve();
  }
  mock.timers.tick(ms);
  for (let turn = 0; turn < 20; turn += 1) {
    // Each turn lets one more step of the same exchange finish.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await Promise.resolve();
  }
}

function shown() {
  return toast.toasts().map(({ id, title, type }) => ({ id, title, type }));
}

void describe("a change whose answer may be lost", () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout"] });
  });
  afterEach(() => {
    mock.timers.reset();
    toast.dismiss();
  });

  void it("is sent once and says nothing when the server answers", async () => {
    for (const answer of [SAVED, { ok: false, code: "stale_version" } as const]) {
      const { send, keys } = server(answer);
      // One change at a time, as a person makes them.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.deepEqual(await confirmSave(send), answer);
      assert.equal(keys.length, 1);
      assert.deepEqual(shown(), []);
    }
  });

  void it("is asked about under the same key until the server knows", async () => {
    const { send, keys } = server(null, PENDING, SAVED);
    const outcome = confirmSave(send);
    await pass(0);
    assert.deepEqual(
      shown().map(({ title, type }) => [title, type]),
      [[CHECKING, "loading"]],
    );
    await pass(1_000);
    await pass(2_000);
    assert.deepEqual(await outcome, SAVED);
    assert.equal(keys.length, 3);
    assert.equal(new Set(keys).size, 1);
    assert.deepEqual(shown(), []);
  });

  void it("waits for the person once asking has not helped, and asks again on their word", async () => {
    const { send, keys } = server(null, null, null, null, SAVED);
    let ended = false;
    const outcome = confirmSave(send).finally(() => {
      ended = true;
    });
    await pass(0);
    await pass(1_000);
    await pass(2_000);
    await pass(4_000);
    const question = toast.toasts().at(0);
    assert.equal(question?.type, "error");
    assert.equal(question.action?.label, "Check again");
    assert.equal(question.duration, Number.POSITIVE_INFINITY);
    await pass(60_000);
    assert.equal(ended, false);
    assert.equal(keys.length, 4);

    question.action.onAction?.(undefined, { source: "keyboard" });
    await pass(0);
    assert.equal(toast.toasts().at(0)?.action, undefined);
    await pass(1_000);
    assert.deepEqual(await outcome, SAVED);
    assert.equal(new Set(keys).size, 1);
  });

  void it("comes back unconfirmed when the person closes the question", async () => {
    const { send } = server();
    const outcome = confirmSave(send);
    await pass(0);
    await pass(1_000);
    await pass(2_000);
    await pass(4_000);
    toast.dismiss();
    assert.deepEqual(await outcome, { ok: false, code: "pending" });
    assert.deepEqual(shown(), []);
  });

  void it("speaks through the toast the caller already shows", async () => {
    const { send } = server(PENDING, SAVED);
    const outcome = confirmSave(send, "save:1");
    toast.promise(outcome, { loading: "Saving…", success: "Saved." }, { id: "save:1" });
    await pass(0);
    assert.deepEqual(shown(), [{ id: "save:1", title: CHECKING, type: "loading" }]);
    await pass(1_000);
    await outcome;
    await pass(0);
    assert.deepEqual(shown(), [{ id: "save:1", title: "Saved.", type: "success" }]);
  });
});
