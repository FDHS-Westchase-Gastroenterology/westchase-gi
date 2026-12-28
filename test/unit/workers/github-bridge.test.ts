import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";

import { askGitHub } from "@/domains/website/server/integrations";

import { handler } from "../../../workers/github-bridge/handler";
import { loadSettings } from "../../../workers/settings";
import { openGitHub } from "../../support/github";
import type { FakeGitHub } from "../../support/github";
import { openFunction } from "../../support/lambda";
import type { TestFunction } from "../../support/lambda";

/* The one way from the clinic's private network to GitHub: the portal invokes a function outside
   it, which does what is on a short list and answers with what GitHub lists. */

void describe("the GitHub bridge", () => {
  let github: FakeGitHub;
  let bridge: TestFunction;
  let answer: typeof handler;

  before(async () => {
    bridge = await openFunction("wgi-test-github-bridge", async (event) => ({
      ...(await answer(event)),
    }));
  });
  after(async () => bridge.close());
  beforeEach(() => {
    answer = handler;
    github = openGitHub();
    process.env.WGI_GITHUB_BRIDGE_FUNCTION = "wgi-test-github-bridge";
  });
  afterEach(() => {
    github.close();
    Reflect.deleteProperty(process.env, "WGI_GITHUB_BRIDGE_FUNCTION");
    Reflect.deleteProperty(process.env, "APP_ENV");
  });

  void it("carries a change out and brings GitHub's list back", async () => {
    const reply = await askGitHub({ operation: "invite", login: "cleo" });
    assert.ok(reply?.ok === true);
    assert.equal(reply.status, 204);
    assert.deepEqual(
      reply.snapshot?.invitations?.map(({ login }) => login),
      ["bob", "cleo"],
    );
  });

  void it("does nothing that is not on its list", async () => {
    for (const event of [
      null,
      { operation: "delete_repository" },
      { operation: "invite", login: "FDHS-Westchase-Gastroenterology" },
      { operation: "revoke", login: "fdhs-westchase-gastroenterology" },
      { operation: "revoke", login: "../../orgs" },
      { operation: "invite", login: "cleo", permission: "admin" },
      { operation: "cancel_invitation", invitationId: "80" },
    ]) {
      // One at a time, so that nothing any of them did could be another's.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await assert.rejects(handler(event), /does not do that/u);
    }
    assert.deepEqual(github.changes, []);
  });

  void it("is asked once, and an answer that never came or makes no sense is no answer", async () => {
    let asked = 0;
    answer = async () => {
      asked += 1;
      return Promise.reject(new Error("timed out"));
    };
    assert.equal(await askGitHub({ operation: "revoke", login: "ann" }), null);
    assert.equal(asked, 1);
    process.env.WGI_GITHUB_BRIDGE_FUNCTION = "another-function";
    assert.equal(await askGitHub({ operation: "revoke", login: "ann" }), null);
  });

  void it("is the only way there is in Production", async () => {
    process.env.WGI_GITHUB_BRIDGE_FUNCTION = "";
    process.env.APP_ENV = "production";
    assert.deepEqual(await askGitHub({ operation: "revoke", login: "ann" }), {
      ok: false,
      failed: "configuration",
      status: null,
    });
    assert.deepEqual(github.changes, []);
    process.env.APP_ENV = "staging";
    assert.equal((await askGitHub({ operation: "read" }))?.ok, true);
  });
});

void describe("a worker's settings", () => {
  afterEach(() => {
    Reflect.deleteProperty(process.env, "WGI_PARAMETERS");
  });

  void it("are read from the names it was given, and nothing else is", async (t) => {
    const asked: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: URL) => {
      asked.push(url.searchParams.get("name") ?? "");
      return Promise.resolve(Response.json({ Parameter: { Value: `value ${asked.length}` } }));
    });
    process.env.WGI_PARAMETERS =
      "WGI_TEST_ONE=/wgi/test/worker/one, WGI_TEST_TWO=/wgi/test/worker/two";
    await loadSettings();
    assert.deepEqual(asked, ["/wgi/test/worker/one", "/wgi/test/worker/two"]);
    assert.equal(process.env.WGI_TEST_ONE, "value 1");
    assert.equal(process.env.WGI_TEST_TWO, "value 2");
  });

  void it("stop a worker that cannot have them", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
      Promise.resolve(Response.json({ message: "no" }, { status: 400 })),
    );
    process.env.WGI_PARAMETERS = "WGI_TEST_THREE=/wgi/test/worker/three";
    await assert.rejects(loadSettings(), /could not be read \(400\)/u);
    for (const list of ["WGI_TEST_THREE", "PATH=/etc/passwd", "lower=/wgi/a", "A=/wgi/a b"]) {
      process.env.WGI_PARAMETERS = list;
      // They share one variable of the process.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await assert.rejects(loadSettings(), /setting that is not one/u);
    }
    assert.equal(process.env.WGI_TEST_THREE, undefined);
  });
});
