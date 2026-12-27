import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import { deliver } from "@/domains/notifications/server/deliveries";
import type { RequestCommand } from "@/domains/requests/contract/command";
import { addNote, executeRequestCommand } from "@/domains/requests/server/commands";
import { readFullRecord } from "@/domains/requests/server/record-reads";
import {
  prepareIdRequestPrintPacket,
  prepareStatusRequestPrintPacket,
} from "@/domains/requests/server/request-print";
import type { FhirReader } from "@/platform/medplum/search";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum, TestStaff } from "../../support/medplum";
import { listRecipients, PATIENT, receiveRequest, takeRequest } from "../../support/requests";
import { openMailbox } from "../../support/staff";

let medplum: TestMedplum;
let robin: TestStaff;
let reader: FhirReader;

const decide = async (requestId: string, command: RequestCommand, expectedVersion = "1") => {
  const outcome = await executeRequestCommand(robin, {
    requestId,
    expectedVersion,
    idempotencyKey: randomUUID(),
    command,
  });
  assert.equal(outcome.ok, true);
};

beforeEach(async () => {
  medplum = await startMedplum();
  [robin, reader] = await Promise.all([medplum.staff("staff"), medplum.readerAs("staff")]);
});

void describe("a full record", () => {
  void it("tells everything that happened to a request, newest first", async () => {
    await listRecipients(medplum, [{ email: "desk@mock.com" }]);
    const { id } = await receiveRequest(medplum);
    await deliver(
      { sendEmail: openMailbox().send, portalUrl: "https://portal.example.test/admin" },
      { requestId: id },
    );
    await decide(id, {
      kind: "record_contact_attempt",
      outcome: "reached_follow_up",
      callAgain: { kind: "tomorrow_morning" },
    });
    await addNote(robin, { requestId: id, note: "Fictional note" });
    await decide(id, { kind: "record_contact_and_close", outcome: "no_answer" }, "2");

    const record = await readFullRecord(robin, id, reader);
    assert.ok(record !== null);
    assert.deepEqual(
      {
        name: record.name,
        phone: record.phone,
        email: record.email,
        message: record.message,
        location: record.location,
        time: record.preferredTime,
        locale: record.locale,
        sourcePath: record.sourcePath,
      },
      PATIENT,
    );
    assert.deepEqual(
      [record.state, record.version, record.closureReason, record.callAgainAt],
      ["closed", "3", "no_further_contact", null],
    );
    assert.deepEqual(record.history.map(({ kind }) => kind).toSorted(), [
      "contact_attempt",
      "contact_completed",
      "created",
      "delivery",
      "note",
      "transition",
    ]);
    assert.equal(record.history.at(0)?.kind, "contact_completed");
    assert.equal(record.history.at(-1)?.kind, "created");
    assert.deepEqual(record.actorNames, { [robin.email]: "Robin Example" });
  });

  void it("is null for a request that does not exist", async () => {
    assert.equal(await readFullRecord(robin, randomUUID(), reader), null);
  });
});

void describe("a print packet", () => {
  void it("holds the chosen requests or none at all, oldest first", async () => {
    const [first, second, third] = [
      await takeRequest(robin, "First Example"),
      await takeRequest(robin, "Second Example"),
      await takeRequest(robin, "Third Example"),
    ];
    const packet = await prepareIdRequestPrintPacket([third, first], reader);
    assert.ok(packet.ok);
    assert.deepEqual(
      packet.records.map(({ name }) => name),
      ["First Example", "Third Example"],
    );
    assert.deepEqual(await prepareIdRequestPrintPacket([second, randomUUID()], reader), {
      ok: false,
      reason: "missing",
    });
    const unavailable = { ok: false, reason: "unavailable" };
    assert.deepEqual(await prepareIdRequestPrintPacket([first, first], reader), unavailable);
    assert.deepEqual(await prepareIdRequestPrintPacket(["not-an-id"], reader), unavailable);
    assert.deepEqual(await prepareIdRequestPrintPacket([], reader), unavailable);
  });

  void it("takes every request in the chosen statuses", async () => {
    const [open, closed] = [await takeRequest(robin, "Open Example"), await takeRequest(robin)];
    await decide(closed, { kind: "close_request", reason: "not_actionable" });
    const packet = await prepareStatusRequestPrintPacket(["new"], reader);
    assert.ok(packet.ok);
    assert.deepEqual(
      packet.records.map(({ id }) => id),
      [open],
    );
    medplum.interfere(async (request, forward) =>
      request.url.includes("/QuestionnaireResponse")
        ? Response.json({ resourceType: "OperationOutcome" }, { status: 503 })
        : forward(),
    );
    assert.deepEqual(await prepareStatusRequestPrintPacket(["new"], reader), {
      ok: false,
      reason: "unavailable",
    });
  });
});
