import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import { bookCard } from "@/domains/booking/server/book";
import type { CardBooking } from "@/domains/booking/server/book";
import { executePatientCommand } from "@/domains/patients/server/commands";
import { executeRequestCommand } from "@/domains/requests/server/commands";
import type { AppointmentCommandInput } from "@/domains/scheduling/contract/commands";
import { readAppointment } from "@/domains/scheduling/server/visits/visit-read";

import {
  addPatient,
  addProvider,
  addType,
  startPractice,
  visitCommand,
  visitWith,
} from "../../support/practice";
import type { TestPractice } from "../../support/practice";
import { requestWith, takeRequest } from "../../support/requests";

/* A request and the visit booked for it are one thing to staff: they change together or not at
   all, whichever of the two somebody starts from. */

const NINE = "2027-01-06T14:00:00.000Z";
const TEN = "2027-01-06T15:00:00.000Z";

void describe("visits booked from a request", () => {
  let practice: TestPractice;
  let requestId: string;
  let booking: CardBooking;

  beforeEach(async () => {
    practice = await startPractice();
    const typeId = await addType(practice);
    const providerId = await addProvider(practice, practice.tampaId);
    requestId = await takeRequest(practice.admin);
    booking = {
      idempotencyKey: randomUUID(),
      command: {
        patientId: null,
        providerId,
        locationId: practice.tampaId,
        appointmentTypeId: typeId,
        expectedTypeVersion: "1",
        start: { date: "2027-01-06", time: "09:00" },
        sourceRequestId: requestId,
        requestVersion: "1",
      },
    };
    const { types } = await practice.read();
    booking = {
      ...booking,
      command: { ...booking.command, expectedTypeVersion: String(types[0].version) },
    };
  });

  const request = async () => requestWith(practice.medplum, requestId);
  const card = async (over: Partial<CardBooking["command"]> = {}, key = booking.idempotencyKey) =>
    bookCard(
      practice.admin,
      { idempotencyKey: key, command: { ...booking.command, ...over } },
      practice.reader,
    );
  const patients = async () => practice.medplum.records.all("Patient");
  const visits = async () => practice.medplum.records.all("Appointment");
  /** Books the request and returns its visit. */
  const booked = async () => {
    assert.deepEqual(await card(), { ok: true });
    return (await visits())[0].id;
  };
  const send = async (command: AppointmentCommandInput["command"]) =>
    visitCommand(practice, command);

  void it("registers the requester, books the visit and the request in two saves", async () => {
    const id = await booked();
    const [patient, ...others] = await patients();
    assert.deepEqual(others, []);
    const visit = await visitWith(practice, id);
    const { work, patientId, appointmentId, version } = await request();
    assert.deepEqual([visit.patientId, visit.requestId], [patient.id, requestId]);
    assert.deepEqual(
      [work.state, work.appointmentAt, patientId, appointmentId, version],
      ["booked", NINE, patient.id, id, 2],
    );
  });

  void it("answers a booking sent again with the first one, though the request moved on", async () => {
    await booked();
    assert.deepEqual(await card(), { ok: true });
    assert.equal((await visits()).length, 1);
    assert.equal((await patients()).length, 1);
    assert.deepEqual(await card({}, randomUUID()), { ok: false, code: "request_already_booked" });
  });

  void it("keeps the patient when the time is gone, and books them under the same request", async () => {
    const other = await addPatient(practice, "Sam Example");
    const command = { ...booking.command, sourceRequestId: null, requestVersion: null };
    await send({ kind: "book", ...command, patientId: other });
    assert.deepEqual(await card(), { ok: false, code: "provider_conflict" });
    const { work, patientId } = await request();
    assert.equal(work.state, "new");
    assert.notEqual(patientId, null);
    const later = { start: { date: "2027-01-06", time: "10:00" } };
    assert.deepEqual(await card(later, randomUUID()), { ok: true });
    assert.equal((await patients()).length, 2);
    assert.equal((await request()).patientId, patientId);
  });

  void it("registers one patient when two people book the same request", async () => {
    const results = await Promise.all([
      card(),
      card({ start: { date: "2027-01-06", time: "10:00" } }, randomUUID()),
    ]);
    assert.equal(results.filter(({ ok }) => ok).length, 1);
    assert.equal((await patients()).length, 1);
    assert.equal((await visits()).length, 1);
  });

  void it("refuses a request somebody changed since the card was opened", async () => {
    await executeRequestCommand(practice.admin, {
      requestId,
      expectedVersion: "1",
      idempotencyKey: randomUUID(),
      command: {
        kind: "record_contact_attempt",
        outcome: "voicemail",
        callAgain: { kind: "tomorrow_morning" },
      },
    });
    assert.deepEqual(await card(), { ok: false, code: "request_stale_version" });
    assert.deepEqual([(await patients()).length, (await visits()).length], [0, 0]);
  });

  void it("moves the request's appointment time with the visit", async () => {
    const id = await booked();
    const move = {
      kind: "reschedule",
      id,
      expectedVersion: "1",
      providerId: booking.command.providerId,
      locationId: practice.tampaId,
      start: { date: "2027-01-06", time: "10:00" },
    } as const;
    const blind = await send(move);
    assert.equal("code" in blind && blind.code, "request_version_required");
    const moved = await send({ ...move, requestVersion: "2" });
    assert.equal(moved.ok, true);
    const after = await request();
    assert.deepEqual([after.work.state, after.work.appointmentAt], ["booked", TEN]);
    // Moving a visit is no new decision about the request, and the request has still changed.
    assert.equal(after.version, 3);
  });

  void it("puts the request back on the call list when the visit is cancelled", async () => {
    const id = await booked();
    const cancelled = await send({
      kind: "cancel",
      id,
      expectedVersion: "1",
      reason: "Cannot make it",
      requestVersion: "2",
      requestOutcome: "call_again",
      callAgainOn: "2027-01-07",
    });
    assert.equal(cancelled.ok, true);
    const { work, appointmentId } = await request();
    assert.deepEqual(
      [work.state, work.callAgainAt, work.appointmentAt, appointmentId],
      ["contacted", "2027-01-07T13:00:00.000Z", null, null],
    );
    assert.equal((await practice.medplum.records.all("Slot")).length, 0);
  });

  void it("closes the request when the patient will not come, and undoes both", async () => {
    const id = await booked();
    const cancel = {
      kind: "cancel",
      id,
      expectedVersion: "1",
      reason: "Went elsewhere",
      requestVersion: "2",
    } as const;
    const undecided = await send(cancel);
    assert.equal(undecided.ok, false);
    assert.equal((await send({ ...cancel, requestOutcome: "close" })).ok, true);
    const closed = await request();
    assert.deepEqual([closed.work.state, closed.appointmentId], ["closed", null]);
    const undone = await send({
      kind: "undo",
      id,
      expectedVersion: "2",
      requestVersion: String(closed.version),
    });
    assert.equal(undone.ok, true);
    const back = await request();
    assert.deepEqual(
      [back.work.state, back.work.appointmentAt, back.appointmentId],
      ["booked", NINE, id],
    );
    assert.equal((await visitWith(practice, id)).status, "scheduled");
  });

  void it("undoes a booking to the request as it was", async () => {
    const before = await request();
    const id = await booked();
    const undone = await send({ kind: "undo", id, expectedVersion: "1", requestVersion: "2" });
    assert.equal(undone.ok, true);
    const after = await request();
    assert.deepEqual([after.work, after.appointmentId], [before.work, null]);
    assert.equal((await visitWith(practice, id)).status, "cancelled");
  });

  void it("does not undo a visit whose request somebody worked since", async () => {
    const id = await booked();
    await send({
      kind: "cancel",
      id,
      expectedVersion: "1",
      reason: "Cannot make it",
      requestVersion: "2",
      requestOutcome: "call_again",
      callAgainOn: "2027-01-07",
    });
    const worked = await executeRequestCommand(practice.admin, {
      requestId,
      expectedVersion: "3",
      idempotencyKey: randomUUID(),
      command: { kind: "close_request", reason: "not_actionable" },
    });
    assert.equal(worked.ok, true);
    const undone = await send({ kind: "undo", id, expectedVersion: "2", requestVersion: "4" });
    assert.equal("code" in undone && undone.code, "request_undo_unavailable");
    assert.equal((await visitWith(practice, id)).status, "cancelled");
  });

  void it("shows both sides of the visit's history", async () => {
    const id = await booked();
    const read = await readAppointment(practice.admin, id, practice.reader);
    assert.ok(read.ok);
    assert.deepEqual(
      [read.appointment.patientName, read.appointment.providerName, read.request?.state],
      ["Maria Delgado", "Morgan Sample", "booked"],
    );
    const [change] = read.history.items;
    assert.deepEqual(
      [change.command, change.before, change.requestChange?.before.state, change.actor.email],
      ["book", null, "new", practice.admin.email],
    );
    assert.equal(read.undo?.changeId, change.id);
  });

  void it("leaves the visit with its patient when the request is taken off them", async () => {
    const id = await booked();
    const { patientId } = await request();
    const unlinked = await executePatientCommand(practice.admin, {
      idempotencyKey: randomUUID(),
      command: {
        kind: "unlink_request",
        patientId: patientId ?? "",
        expectedVersion: "1",
        requestId,
      },
    });
    assert.equal(unlinked.ok, true);
    const visit = await visitWith(practice, id);
    assert.deepEqual([visit.patientId, visit.requestId], [patientId, null]);
    const after = await request();
    assert.deepEqual([after.patientId, after.appointmentId], [null, null]);
    // The visit is on its own from here.
    const undone = await send({ kind: "undo", id, expectedVersion: "1" });
    assert.equal(undone.ok, true);
  });
});
