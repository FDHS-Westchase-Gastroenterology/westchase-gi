import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import type { RequestCommand } from "@/domains/requests/contract/command";
import { readHomeLine, readHomeList } from "@/domains/requests/server/home-list";
import type { FhirReader } from "@/platform/medplum/search";

import { auditEvents, failing, startMedplum } from "../../support/medplum";
import type { TestMedplum, TestStaff } from "../../support/medplum";
import { decideRequest, NOT_ACTIONABLE, takeRequest } from "../../support/requests";

let medplum: TestMedplum;
let robin: TestStaff;
let reader: FhirReader;

const LATER: RequestCommand = {
  kind: "record_contact_attempt",
  outcome: "no_answer",
  callAgain: { kind: "tomorrow_morning" },
};

const home = async (linked?: string, now = new Date()) =>
  readHomeList(robin, { linked, now }, reader);

/** What the evidence says was looked at, and how much of it. */
async function looks() {
  return (await auditEvents(medplum, "access"))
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
    await decideRequest(robin, waiting, LATER);
    await decideRequest(robin, closed, NOT_ACTIONABLE);
    // Its day was chosen a week ago, and has come and gone.
    await decideRequest(robin, overdue, LATER, { now: new Date(Date.now() - 7 * 86_400_000) });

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
    const evidence = await auditEvents(medplum, "access");
    assert.ok(!JSON.stringify(evidence).includes("Fresh Example"));

    medplum.interfere(
      failing(async (request) => (await request.clone().text()).includes("requests.list"), 500),
    );
    assert.equal((await home()).lines, null);
  });

  void it("fails instead of showing part of the day", async () => {
    await takeRequest(robin);
    medplum.interfere(failing(({ url }) => url.includes("/Person")));
    assert.deepEqual(await home(), { lines: null, closedCapped: false });
  });

  void it("keeps a request it cannot read whole from passing as a shorter day", async () => {
    const id = await takeRequest(robin);
    const [task] = await medplum.records.all("Task");
    assert.equal(task.id, id);
    const { extension: _facts, ...bare } = task;
    await medplum.records.damage(bare);
    assert.equal((await home()).lines, null);
  });

  void it("still shows the open requests when only the closed ones cannot be read", async () => {
    const [open, closed] = [await takeRequest(robin), await takeRequest(robin)];
    await decideRequest(robin, closed, NOT_ACTIONABLE);
    medplum.interfere(
      failing(async (request) => {
        const body = decodeURIComponent(await request.clone().text());
        return request.url.includes("/Task") && body.includes("|closed");
      }),
    );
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
    // An invalid or missing linked id never breaks the list.
    assert.deepEqual(
      (await home("not-a-uuid")).lines?.map(({ id }) => id),
      [open],
    );
    assert.deepEqual(
      (await home(randomUUID())).lines?.map(({ id }) => id),
      [open],
    );
  });

  void it("still loads open rows when staff names cannot be looked up", async () => {
    const id = await takeRequest(robin, "No Staff Example");
    medplum.interfere(failing(({ url }) => url.includes("/Practitioner")));
    const { lines } = await home();
    assert.deepEqual(
      lines?.map((line) => [line.id, line.actorName]),
      [[id, "Unknown staff"]],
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
