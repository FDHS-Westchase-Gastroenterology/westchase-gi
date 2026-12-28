import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import { instantAt } from "@/platform/time/practice-clock";

import {
  addPatient,
  addProvider,
  addType,
  bookingOf,
  bookVisit,
  setClock,
  startPractice,
  visitCommand,
  visitWith,
} from "../../support/practice";
import type { AppointmentCommand, TestPractice, Wanted } from "../../support/practice";

/* What staff can do to a visit that no request asked for, on Wednesday 6 January 2027. A visit
   lasts half an hour and its provider needs ten minutes after it. */

const DAY = "2027-01-06";
const MINUTE = 60_000;
/** The instant a wall-clock minute of that day is. */
const at = (time: string): string => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return new Date(instantAt(DAY, hours * 60 + minutes)).toISOString();
};

void describe("visits", () => {
  let practice: TestPractice;
  let typeId: string;
  let morgan: string;
  let riley: string;
  let pat: string;
  let sam: string;
  let first: Wanted;

  beforeEach(async () => {
    practice = await startPractice();
    typeId = await addType(practice, { bufferAfterMinutes: 10 });
    morgan = await addProvider(practice, practice.tampaId);
    riley = await addProvider(practice, practice.tampaId, { name: "Riley Sample" });
    pat = await addPatient(practice);
    sam = await addPatient(practice, "Sam Example");
    first = {
      patientId: pat,
      providerId: morgan,
      locationId: practice.tampaId,
      appointmentTypeId: typeId,
      time: "09:00",
    };
  });

  const send = async (command: AppointmentCommand, key?: string) =>
    visitCommand(practice, command, key);
  const book = async (wanted: Wanted, key?: string) => send(await bookingOf(practice, wanted), key);
  const slots = async () =>
    (await practice.medplum.records.all("Slot"))
      .map(({ status, start, end }) => ({ status, start, end }))
      .toSorted((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const counts = async () => {
    const { records } = practice.medplum;
    const [visits, held, events, receipts] = await Promise.all([
      records.all("Appointment"),
      records.all("Slot"),
      records.all("AuditEvent"),
      records.all("Basic"),
    ]);
    const isVisitEvent = events.filter(
      ({ subtype }) =>
        subtype?.some(({ code }) => code?.startsWith("appointment.") === true) === true,
    );
    return [visits.length, held.length, isVisitEvent.length, receipts.length];
  };

  void it("books a visit, the time after it and its place in one save", async () => {
    const saved = await book(first);
    assert.equal(saved.ok, true);
    const visit = await visitWith(practice, saved.id);
    assert.deepEqual(
      [visit.status, visit.startsAt, visit.endsAt, visit.version, visit.slotIds.length],
      ["scheduled", at("09:00"), at("09:30"), 1, 3],
    );
    assert.deepEqual(
      (await slots()).map(({ status, start, end }) => [
        status,
        new Date(start).toISOString(),
        new Date(end).toISOString(),
      ]),
      [
        ["busy", at("09:00"), at("09:30")],
        ["busy", at("09:00"), at("09:30")],
        ["busy-unavailable", at("09:30"), at("09:40")],
      ],
    );
  });

  void it("keeps one patient and one provider to one visit at a time", async () => {
    // With starts every quarter hour, a visit can begin inside another.
    const { configurationId } = practice;
    await practice.change({
      kind: "set_booking_interval",
      id: configurationId,
      expectedVersion: "1",
      minutes: 15,
    });
    const visit = await bookVisit(practice, first);
    const outcome = async (wanted: Partial<Wanted>) => {
      const result = await book({ ...first, ...wanted });
      return result.ok ? "booked" : result.code;
    };
    assert.equal(await outcome({ providerId: riley, time: "09:15" }), "patient_conflict");
    // Half past is free for the patient but not for the provider, who still needs ten minutes.
    assert.equal(await outcome({ patientId: sam, time: "09:30" }), "provider_conflict");
    assert.equal(
      await outcome({ patientId: sam, time: "09:30", locationId: practice.lutzId }),
      "time_unavailable",
    );
    assert.equal(await outcome({ providerId: riley, time: "09:30" }), "booked");
    assert.equal(await outcome({ patientId: sam, time: "09:45" }), "booked");
    assert.equal((await visitWith(practice, visit)).version, 1);
  });

  void it("does not let a provider be at two offices at once", async () => {
    await bookVisit(practice, first);
    const { providers } = await practice.read();
    // Morgan works in Lutz from that day on, and the visit in Tampa stays until staff move it.
    await practice.change({
      kind: "set_provider_weekly_hours",
      id: morgan,
      expectedVersion: String(providers.find(({ id }) => id === morgan)?.hoursVersion),
      startsOn: DAY,
      keepBooked: true,
      dryRun: false,
      hours: [{ locationId: practice.lutzId, weekday: 3, openMinute: 540, closeMinute: 720 }],
    });
    await practice.change({
      kind: "set_booking_interval",
      id: practice.configurationId,
      expectedVersion: "1",
      minutes: 15,
    });
    const other = { ...first, patientId: sam, locationId: practice.lutzId };
    const blocked = await book({ ...other, time: "09:30" });
    assert.equal("code" in blocked && blocked.code, "provider_conflict");
    assert.equal((await book({ ...other, time: "09:45" })).ok, true);
  });

  void it("refuses what the practice does not offer, and saves nothing", async () => {
    const before = await counts();
    const code = async (wanted: Partial<Wanted>) => {
      const result = await book({ ...first, ...wanted });
      return result.ok ? "booked" : result.code;
    };
    assert.equal(await code({ date: "2027-01-03" }), "appointment_in_past");
    assert.equal(await code({ date: "2027-03-14", time: "02:30" }), "invalid_local_time");
    assert.equal(await code({ patientId: randomUUID() }), "patient_not_found");
    assert.equal(await code({ providerId: randomUUID() }), "provider_unavailable");
    assert.equal(await code({ locationId: randomUUID() }), "location_unavailable");
    assert.equal(await code({ expectedTypeVersion: "7" }), "type_changed");
    assert.equal(await code({ time: "13:00" }), "time_unavailable");
    assert.equal(await code({ time: "11:45" }), "time_unavailable");
    assert.equal(await code({ date: "2027-01-09" }), "time_unavailable");
    assert.deepEqual(await counts(), before);
  });

  void it("lets one of two people take a time they both saw open", async () => {
    const [one, two] = await Promise.all([book(first), book({ ...first, patientId: sam })]);
    assert.notEqual(one.ok, two.ok);
    const lost = one.ok ? two : one;
    assert.equal("code" in lost && lost.code, "provider_conflict");
    const [visits, held, events] = await counts();
    assert.deepEqual([visits, held, events], [1, 3, 1]);
  });

  void it("books once however often the same booking is sent", async () => {
    const key = randomUUID();
    const booking = await bookingOf(practice, first);
    const [one, two] = await Promise.all([send(booking, key), send(booking, key)]);
    assert.equal(one.ok, true);
    assert.deepEqual(two, one);
    assert.deepEqual(await send(booking, key), one);
    assert.deepEqual((await counts()).slice(0, 3), [1, 3, 1]);
    const changed = await send({ ...booking, start: { date: DAY, time: "10:00" } }, key);
    assert.equal("code" in changed && changed.code, "idempotency_conflict");
  });

  void it("finds a booking whose answer was lost", async () => {
    let lost = 0;
    practice.medplum.interfere(async (request, forward) => {
      const response = await forward();
      if (lost > 0 || request.method !== "POST" || !request.url.endsWith("/fhir/R4")) {
        return response;
      }
      lost += 1;
      throw new TypeError("fetch failed");
    });
    const saved = await book(first);
    practice.medplum.interfere(null);
    assert.equal(lost, 1);
    assert.equal(saved.ok, true);
    assert.deepEqual((await counts()).slice(0, 3), [1, 3, 1]);
  });

  void it("moves a visit in place and lets go of the time it had", async () => {
    const id = await bookVisit(practice, first);
    const moved = await send({
      kind: "reschedule",
      id,
      expectedVersion: "1",
      providerId: riley,
      locationId: practice.tampaId,
      start: { date: DAY, time: "10:00" },
      reason: "Asked for later",
    });
    assert.deepEqual(moved, { ok: true, entity: "appointment", id, version: "2" });
    const visit = await visitWith(practice, id);
    assert.deepEqual(
      [visit.patientId, visit.providerId, visit.startsAt, visit.endsAt],
      [pat, riley, at("10:00"), at("10:30")],
    );
    assert.equal((await slots()).length, 3);
    assert.equal((await book({ ...first, patientId: sam })).ok, true);
    const stale = await send({
      kind: "cancel",
      id,
      expectedVersion: "1",
      reason: "No longer needed",
    });
    assert.deepEqual(stale, { ok: false, code: "stale_version", currentVersion: "2" });
  });

  void it("moves a visit onto part of the time it already has", async () => {
    await practice.change({
      kind: "set_booking_interval",
      id: practice.configurationId,
      expectedVersion: "1",
      minutes: 15,
    });
    const id = await bookVisit(practice, first);
    const moved = await send({
      kind: "reschedule",
      id,
      expectedVersion: "1",
      providerId: morgan,
      locationId: practice.tampaId,
      start: { date: DAY, time: "09:15" },
    });
    assert.equal(moved.ok, true);
    assert.equal((await visitWith(practice, id)).startsAt, at("09:15"));
  });

  void it("keeps a visit's own length when the type changes, until staff choose the type", async () => {
    const id = await bookVisit(practice, first);
    const { types } = await practice.read();
    await practice.change({
      kind: "save_appointment_type",
      id: typeId,
      expectedVersion: String(types[0].version),
      name: "Office visit",
      durationMinutes: 45,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      icon: "stethoscope",
      description: null,
      providerIds: [morgan, riley],
    });
    const move = {
      kind: "reschedule",
      id,
      providerId: morgan,
      locationId: practice.tampaId,
      start: { date: DAY, time: "10:00" },
    } as const;
    assert.equal((await send({ ...move, expectedVersion: "1" })).ok, true);
    const kept = await visitWith(practice, id);
    assert.deepEqual([kept.durationMinutes, kept.bufferAfterMinutes], [30, 10]);
    const stale = await send({
      ...move,
      expectedVersion: "2",
      appointmentTypeId: typeId,
      expectedTypeVersion: String(types[0].version),
    });
    assert.equal("code" in stale && stale.code, "type_changed");
    const chosen = await send({
      ...move,
      expectedVersion: "2",
      appointmentTypeId: typeId,
      expectedTypeVersion: String((await practice.read()).types[0].version),
    });
    assert.equal(chosen.ok, true);
    const updated = await visitWith(practice, id);
    assert.deepEqual([updated.durationMinutes, updated.bufferAfterMinutes], [45, 0]);
  });

  void it("frees the time of a cancelled visit and books it again on Undo", async () => {
    const id = await bookVisit(practice, first);
    const cancelled = await send({
      kind: "cancel",
      id,
      expectedVersion: "1",
      reason: "No longer needed",
    });
    assert.equal(cancelled.ok, true);
    assert.deepEqual(await slots(), []);
    const undone = await send({ kind: "undo", id, expectedVersion: "2" });
    assert.deepEqual(undone, { ok: true, entity: "appointment", id, version: "3" });
    const visit = await visitWith(practice, id);
    assert.deepEqual([visit.status, visit.reason, visit.slotIds.length], ["scheduled", null, 3]);
    const again = await send({ kind: "undo", id, expectedVersion: "3" });
    assert.equal("code" in again && again.code, "undo_unavailable");
  });

  void it("does not undo over somebody else's visit", async () => {
    const id = await bookVisit(practice, first);
    await send({ kind: "cancel", id, expectedVersion: "1", reason: "No longer needed" });
    await bookVisit(practice, { ...first, patientId: sam });
    const undone = await send({ kind: "undo", id, expectedVersion: "2" });
    assert.equal("code" in undone && undone.code, "provider_conflict");
    assert.equal((await visitWith(practice, id)).status, "cancelled");
  });

  void it("takes a move back to the exact visit before it", async () => {
    const id = await bookVisit(practice, first);
    const before = await visitWith(practice, id);
    await send({
      kind: "reschedule",
      id,
      expectedVersion: "1",
      providerId: riley,
      locationId: practice.tampaId,
      start: { date: DAY, time: "10:00" },
    });
    assert.equal((await send({ kind: "undo", id, expectedVersion: "2" })).ok, true);
    const after = await visitWith(practice, id);
    const facts = ({
      startsAt,
      endsAt,
      providerId,
      officeId,
      typeId: type,
      status,
    }: typeof before) => ({
      startsAt,
      endsAt,
      providerId,
      officeId,
      type,
      status,
    });
    assert.deepEqual(facts(after), facts(before));
    assert.equal((await slots()).length, 3);
  });

  void it("offers Undo for a quarter of an hour", async () => {
    const id = await bookVisit(practice, first);
    setClock(new Date(Date.now() + 15 * MINUTE + 1).toISOString());
    const late = await send({ kind: "undo", id, expectedVersion: "1" });
    assert.equal("code" in late && late.code, "undo_unavailable");
  });

  void it("follows a visit from arrival to its end, and keeps its time", async () => {
    const id = await bookVisit(practice, { ...first, date: "2027-01-04", time: "11:00" });
    const early = await send({ kind: "complete", id, expectedVersion: "1" });
    assert.equal("code" in early && early.code, "illegal_transition");
    setClock("2027-01-04T10:55:00-05:00");
    assert.equal((await send({ kind: "check_in", id, expectedVersion: "1" })).ok, true);
    assert.equal((await send({ kind: "complete", id, expectedVersion: "2" })).ok, true);
    const done = await visitWith(practice, id);
    assert.deepEqual([done.status, done.slotIds.length], ["completed", 3]);
    assert.equal((await send({ kind: "undo", id, expectedVersion: "3" })).ok, true);
    assert.equal((await visitWith(practice, id)).status, "checked_in");
  });

  void it("lets nobody but active staff change a visit", async () => {
    const result = await visitCommand(
      { ...practice, admin: { ...practice.admin, id: randomUUID() } },
      await bookingOf(practice, first),
    );
    assert.deepEqual(result, { ok: false, code: "unauthorized" });
  });
});
