import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { z } from "zod";

import { buildWorkers } from "../../../scripts/build-workers.mjs";
import { openMailSink } from "../../support/mail-sink";
import { startPractice } from "../../support/practice";
import { listRecipients, receiveRequest } from "../../support/requests";

/* What AWS runs is the bundle and not the source, so each one is loaded and does its work here. */

const moduleSchema = z.object({
  handler: z.custom<(...input: readonly unknown[]) => Promise<unknown>>(
    (value) => typeof value === "function",
  ),
});

void describe("a bundled worker", () => {
  const folder = mkdtempSync(join(tmpdir(), "workers-"));
  const fileOf = (worker: string) => join(folder, worker, "index.mjs");
  const load = async (worker: string) => {
    const loaded: unknown = await import(fileOf(worker));
    return moduleSchema.parse(loaded).handler;
  };

  before(async () => {
    await buildWorkers(folder);
  });
  after(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  void it("sends what waits, from the routine bundle", async (t) => {
    t.mock.method(console, "info", () => undefined);
    const { medplum } = await startPractice();
    const sink = await openMailSink();
    process.env.PORTAL_BASE_URL = "https://portal.mock.com";
    await listRecipients(medplum, [{ email: "front.desk@mock.com" }]);
    await receiveRequest(medplum);
    const handler = await load("routine");
    const report = { job: "deliveries", ended: { delivered: 1 } };
    assert.deepEqual(await handler({ job: "deliveries" }), report);
    assert.equal(sink.messages.length, 1);
    await sink.close();
  });

  void it("finds no change to carry out, from the account bundle", async () => {
    await startPractice();
    const handler = await load("account-admin");
    const context = { getRemainingTimeInMillis: () => 30_000 };
    const report = z.object({ closed: z.literal(0) }).loose();
    report.parse(await handler({}, context));
  });

  void it("does only what it is for, from the GitHub bundle", async () => {
    const handler = await load("github-bridge");
    await assert.rejects(handler({ operation: "delete-everything" }), /does not do that/u);
  });

  void it("keeps the clinic's records out of reach of the GitHub bundle", () => {
    const text = readFileSync(fileOf("github-bridge"), "utf8");
    assert.doesNotMatch(text, /MEDPLUM_|WGI_SESSIONS_TABLE|SES_FROM/u);
  });
});
