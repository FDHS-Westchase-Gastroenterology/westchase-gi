import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { operationLedger } from "@/platform/store/operations";

import { handler } from "../../../workers/routine/handler";
import { openMailSink } from "../../support/mail-sink";
import type { MailSink } from "../../support/mail-sink";
import { setClock, startPractice } from "../../support/practice";
import type { TestPractice } from "../../support/practice";
import { preserveEnv } from "../../support/process";
import { listRecipients, receiveRequest } from "../../support/requests";

/* The worker that runs on a schedule: what each of its jobs does, and what it says about it. */

preserveEnv();

void describe("the routine worker", () => {
  let practice: TestPractice;
  let sink: MailSink;
  let said: string[];

  beforeEach(async () => {
    practice = await startPractice();
    sink = await openMailSink();
    process.env.PORTAL_BASE_URL = "https://portal.mock.com";
    said = [];
    const keep = (line: unknown) => {
      said.push(String(line));
    };
    mock.method(console, "info", keep);
    mock.method(console, "error", keep);
  });
  afterEach(async () => {
    mock.restoreAll();
    await sink.close();
  });

  void it("sends the notifications a stopped server left behind", async () => {
    await listRecipients(practice.medplum, [{ email: "front.desk@mock.com" }]);
    await receiveRequest(practice.medplum);
    assert.deepEqual(await handler({ job: "deliveries" }), {
      job: "deliveries",
      ended: { delivered: 1 },
    });
    assert.equal(sink.messages.length, 1);
    assert.deepEqual(await handler({ job: "deliveries" }), { job: "deliveries", ended: {} });
  });

  void it("raises one alert for a case, which names nobody", async () => {
    const ledger = operationLedger();
    const member = practice.admin.id;
    await ledger.begin({ handle: "never-arrived", family: "clinical", member });
    setClock("2027-01-04T15:10:00Z");
    assert.deepEqual(await handler({ job: "reconciliation" }), {
      job: "reconciliation",
      opened: 1,
      closed: 0,
      settled: 1,
      isPartial: false,
    });
    await handler({ job: "reconciliation" });
    const alerts = said.filter((line) => line.includes("recovery-case-opened"));
    assert.equal(alerts.length, 1);
    assert.match(
      alerts[0],
      /^\{"alert":"recovery-case-opened","reference":"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"\}$/u,
    );
    assert.ok(!said.join("\n").includes(member));
    assert.ok(!said.join("\n").includes("never-arrived"));
  });

  void it("counts what the retention rules would apply to and removes nothing", async () => {
    const { id } = await receiveRequest(practice.medplum);
    assert.deepEqual(await handler({ job: "retention-preview" }), {
      job: "retention-preview",
      unconverted: 0,
      converted: 0,
      held: 0,
      unclassified: 0,
      audits: 0,
    });
    assert.ok(!said.join("\n").includes(id));
    assert.equal((await practice.medplum.records.all("Task")).length, 1);
  });

  void it("does nothing for an event that names no job of its own", async () => {
    for (const event of [null, {}, { job: "dispose" }, "deliveries"]) {
      // One at a time, so each is seen to be turned away.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await assert.rejects(handler(event));
    }
    assert.deepEqual(said, []);
  });
});
