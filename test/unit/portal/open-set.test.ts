import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import type { RequestCommand } from "@/domains/requests/contract/command";
import { executeRequestCommand } from "@/domains/requests/server/commands";
import { readHomeLine } from "@/domains/requests/server/home-line-for";
import { readHomeList } from "@/domains/requests/server/home-list";
import { SYSTEM } from "@/platform/medplum/names";
import type { FhirReader } from "@/platform/medplum/search";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum, TestStaff } from "../../support/medplum";
import { takeRequest } from "../../support/requests";

let medplum: TestMedplum;
let robin: TestStaff;
let reader: FhirReader;

const LATER: RequestCommand = {
  kind: "record_contact_attempt",
  outcome: "no_answer",
  callAgain: { kind: "tomorrow_morning" },
};
const CLOSE: RequestCommand = { kind: "close_request", reason: "not_actionable" };

const decide = async (requestId: string, command: RequestCommand, now = new Date()) => {
  const outcome = await executeRequestCommand(
    robin,
    { requestId, expectedVersion: "1", idempotencyKey: randomUUID(), command },
    now,
  );
  assert.equal(outcome.ok, true);
};

const home = async (linked?: string, now = new Date()) =>
  readHomeList(robin, { linked, now }, reader);

/** What the evidence says was looked at, and how much of it. */
async function looks() {
  const events = await medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|access` });
  return events
    .map((event) => {
      const count = event.extension?.find(({ url }) => url.endsWith("/result-count"));
      const about = event.entity?.at(0)?.what?.reference ?? "";
      return `${event.subtype?.at(0)?.code} ${count?.valueInteger ?? about}`;
    })
    .toSorted((a, b) => a.localeCompare(b));
}

beforeEach(async () => {
  medplum = await startMedplum();
  [robin, reader] = await Promise.all([medplum.staff("staff"), medplum.readerAs("staff")]);
  mock.method(console, "error", () => {});
});
afterEach(() => {
  mock.restoreAll();
});

void describe("Home's list", () => {
  void it("holds every open request in attention order, then the closed ones", async () => {
    const [fresh, waiting, closed, overdue] = [
      await takeRequest(robin, "Fresh Example"),
      await takeRequest(robin, "Waiting Example"),
      await takeRequest(robin, "Closed Example"),
      await takeRequest(robin, "Overdue Example"),
    ];
    await decide(waiting, LATER);
    await decide(closed, CLOSE);
    // Its day was chosen a week ago, and has come and gone.
    await decide(overdue, LATER, new Date(Date.now() - 7 * 86_400_000));

    const { lines, closedCapped } = await home();
    assert.ok(lines !== null);
    assert.deepEqual(
      lines.map((line) => [line.id, line.bucket, line.name, line.version]),
      [
        [fresh, "new", "Fresh Example", "1"],
        [overdue, "follow_up", "Overdue Example", "2"],
        [waiting, "upcoming", "Waiting Example", "2"],
        [closed, "closed", "Closed Example", "2"],
      ],
    );
    assert.equal(closedCapped, false);
    const late = lines[1];
    assert.deepEqual(
      [late.stamp, late.followUp, late.actorName, late.actorInitials],
      ["Overdue", "overdue", "Robin Example", "RE"],
    );
  });

  void it("shows nothing it has no evidence for, and keeps names out of the evidence", async () => {
    await takeRequest(robin, "Fresh Example");
    assert.equal((await home()).lines?.length, 1);
    assert.deepEqual(await looks(), ["requests.list 1"]);
    const evidence = await medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|access` });
    assert.ok(!JSON.stringify(evidence).includes("Fresh Example"));

    medplum.interfere(async (request, forward) =>
      (await request.clone().text()).includes("requests.list")
        ? Response.json({ resourceType: "OperationOutcome" }, { status: 500 })
        : forward(),
    );
    assert.equal((await home()).lines, null);
  });

  void it("fails instead of showing part of the day", async () => {
    await takeRequest(robin);
    medplum.interfere(async (request, forward) =>
      request.url.includes("/Person")
        ? Response.json({ resourceType: "OperationOutcome" }, { status: 503 })
        : forward(),
    );
    assert.deepEqual(await home(), { lines: null, closedCapped: false });
  });

  void it("keeps a request it cannot read whole from passing as a shorter day", async () => {
    const id = await takeRequest(robin);
    const [task] = await medplum.records.all("Task");
    assert.equal(task.id, id);
    const { extension: _facts, ...bare } = task;
    await medplum.records.update(bare);
    assert.equal((await home()).lines, null);
  });

  void it("still shows the open requests when only the closed ones cannot be read", async () => {
    const [open, closed] = [await takeRequest(robin), await takeRequest(robin)];
    await decide(closed, CLOSE);
    medplum.interfere(async (request, forward) => {
      const body = decodeURIComponent(await request.clone().text());
      return request.url.includes("/Task") && body.includes("|closed")
        ? Response.json({ resourceType: "OperationOutcome" }, { status: 503 })
        : forward();
    });
    assert.deepEqual(
      (await home()).lines?.map(({ id }) => id),
      [open],
    );
    // An address that names one brings it along.
    assert.deepEqual(
      (await home(closed)).lines?.map(({ id, bucket }) => [id, bucket]),
      [
        [open, "new"],
        [closed, "closed"],
      ],
    );
  });
});

void describe("one line of it", () => {
  void it("reads as Home reads it, and says who looked", async () => {
    const id = await takeRequest(robin, "Fresh Example");
    const now = new Date();
    const line = await readHomeLine(robin, id, now, reader);
    assert.deepEqual(line, (await home(undefined, now)).lines?.at(0));
    assert.deepEqual(await looks(), [`request.read Task/${id}`, "requests.list 1"]);
    assert.equal(await readHomeLine(robin, randomUUID(), now, reader), null);
  });
});
