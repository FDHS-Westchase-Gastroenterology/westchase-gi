import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { readDay, readWeek } from "@/domains/scheduling/server/calendar/grid";
import {
  readMonthAvailability,
  readMonthSummary,
} from "@/domains/scheduling/server/calendar/month";
import {
  readWeekProvider,
  saveWeekProvider,
} from "@/domains/scheduling/server/calendar/week-provider";
import {
  canPlaceAppointment,
  readAvailability,
} from "@/domains/scheduling/server/visits/availability";
import { SYSTEM } from "@/platform/medplum/names";

import {
  addPatient,
  addProvider,
  addType,
  bookVisit,
  setClock,
  startPractice,
  visitCommand,
} from "../../support/practice";
import type { TestPractice } from "../../support/practice";

/* What the Schedule shows. Morgan works in Tampa and Riley in Lutz, 9 to noon on weekdays, and
   visits are booked an hour apart. */

const DAY = "2027-01-06";

void describe("the Schedule's reads", () => {
  let practice: TestPractice;
  let typeId: string;
  let morgan: string;
  let riley: string;
  let pat: string;
  beforeEach(async () => {
    practice = await startPractice();
    typeId = await addType(practice);
    morgan = await addProvider(practice, practice.tampaId);
    riley = await addProvider(practice, practice.lutzId, { name: "Riley Sample" });
    pat = await addPatient(practice);
  });

  const visit = async (time: string, date = DAY) =>
    bookVisit(practice, {
      patientId: pat,
      providerId: morgan,
      locationId: practice.tampaId,
      appointmentTypeId: typeId,
      date,
      time,
    });
  const timeOf = (instant: string) =>
    new Date(instant).toLocaleTimeString("en-US", {
      timeZone: "America/New_York",
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    });
  /** Who was shown what, as the access log has it. */
  const evidence = async () =>
    (await practice.medplum.records.all("AuditEvent"))
      .filter(({ type }) => type.system === SYSTEM.audit && type.code === "access")
      .flatMap(({ subtype }) => subtype?.map(({ code }) => code) ?? []);

  void it("shows a day with its visits, what is open and who is off", async () => {
    const id = await visit("10:00");
    const day = await readDay(practice.admin, DAY, practice.reader);
    assert.ok(day.ok);
    assert.deepEqual([day.today, day.activeProviderCount, day.off], ["2027-01-04", 2, []]);
    const [first, second] = day.providers;
    assert.deepEqual([first.name, second.name], ["Morgan Sample", "Riley Sample"]);
    assert.deepEqual(
      first.appointments.map((one) => [one.id, one.patientName, one.version, timeOf(one.startsAt)]),
      [[id, "Pat Example", "1", "10:00"]],
    );
    assert.deepEqual(
      first.open.map(({ startsAt }) => timeOf(startsAt)),
      ["09:00", "11:00"],
    );
    assert.deepEqual([second.openCount, second.seen], [3, null]);
    assert.deepEqual(await evidence(), ["schedule.day"]);
  });

  void it("shows who is off on a weekend and how many a past day saw", async () => {
    const saturday = await readDay(practice.admin, "2027-01-09", practice.reader);
    assert.ok(saturday.ok);
    assert.deepEqual(saturday.providers, []);
    assert.deepEqual(
      saturday.off.map(({ name }) => name),
      ["Morgan Sample", "Riley Sample"],
    );
    const [seen, missed] = [await visit("09:00"), await visit("10:00")];
    setClock("2027-01-06T17:00:00-05:00");
    await visitCommand(practice, { kind: "check_in", id: seen, expectedVersion: "1" });
    await visitCommand(practice, { kind: "complete", id: seen, expectedVersion: "2" });
    await visitCommand(practice, { kind: "no_show", id: missed, expectedVersion: "1" });
    setClock("2027-01-07T08:00:00-05:00");
    const past = await readDay(practice.admin, DAY, await practice.medplum.readerAs("staff"));
    assert.ok(past.ok);
    assert.deepEqual(
      past.providers.map(({ openCount, seen: count, open }) => [openCount, count, open]),
      [
        [null, 1, []],
        [null, 0, []],
      ],
    );
  });

  void it("shows a week for up to three providers", async () => {
    await visit("09:00");
    const week = await readWeek(
      practice.admin,
      { weekStart: "2027-01-03", providerIds: [morgan, riley] },
      practice.reader,
    );
    assert.ok(week.ok);
    const [mine, theirs] = week.providers;
    assert.deepEqual(
      mine.days.map(({ openCount, appointments }) => [openCount, appointments.length]),
      [
        [null, 0],
        [1, 0],
        [3, 0],
        [2, 1],
        [3, 0],
        [3, 0],
        [0, 0],
      ],
    );
    assert.equal(theirs.days[3].openCount, 3);
    const unknown = await readWeek(practice.admin, {
      weekStart: "2027-01-04",
      providerIds: [morgan],
    });
    assert.deepEqual(unknown, { ok: false, code: "invalid_command" });
  });

  void it("sums a month up by day", async () => {
    for (const time of ["09:00", "10:00", "11:00"]) {
      // One after another: they are for the same patient.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await visit(time);
    }
    const month = await readMonthSummary(practice.admin, "2027-01", practice.reader);
    assert.ok(month.ok);
    assert.equal(month.days.length, 31);
    const on = (date: string) => month.days.find((day) => day.date === date);
    assert.deepEqual(on("2027-01-02"), {
      date: "2027-01-02",
      status: "closed",
      open: null,
      bookedShare: null,
      seen: null,
    });
    const full = on(DAY);
    assert.ok(full?.status === "open");
    assert.deepEqual([full.open, full.booked, full.bookedShare], [3, 3, 0.5]);
    assert.deepEqual(
      full.providers.map(({ name, open, locations }) => [name, open, locations.length]),
      [
        ["Morgan Sample", 0, 1],
        ["Riley Sample", 3, 1],
      ],
    );
    // Counts show nothing of any patient.
    assert.deepEqual(await evidence(), []);
  });

  void it("offers a request its month, with a reason where nothing is open", async () => {
    await practice.change({
      kind: "add_time_off",
      id: morgan,
      startsOn: "2027-01-07",
      endsOn: "2027-01-07",
      allDay: true,
      startMinute: null,
      endMinute: null,
      reason: "personal",
      dryRun: false,
    });
    await visit("09:00");
    const month = await readMonthAvailability(
      practice.admin,
      { month: "2027-01", appointmentTypeId: typeId, location: "tampa", patientId: pat },
      practice.reader,
    );
    assert.ok(month.ok);
    const entry = (date: string) => {
      const found = month.days.find((day) => day.date === date)?.providers;
      return found?.map(({ providerName, open, reason }) => [
        providerName,
        open.map(({ time }) => time),
        reason,
      ]);
    };
    assert.deepEqual(entry(DAY), [["Morgan Sample", ["10:00", "11:00"], null]]);
    assert.deepEqual(entry("2027-01-07"), [["Morgan Sample", [], "time_off"]]);
    assert.deepEqual(entry("2027-01-09"), [["Morgan Sample", [], "no_hours"]]);
    const missing = await readMonthAvailability(
      practice.admin,
      { month: "2027-01", appointmentTypeId: typeId, location: "tampa", patientId: typeId },
      practice.reader,
    );
    assert.deepEqual(missing, { ok: false, code: "patient_not_found" });
  });

  void it("offers a day's starts for a booking and for a move", async () => {
    const id = await visit("09:00");
    const where = { providerId: morgan, locationId: practice.tampaId, date: DAY };
    const booking = await readAvailability(
      practice.admin,
      { ...where, appointmentTypeId: typeId, appointmentId: null },
      practice.reader,
    );
    assert.ok(booking.ok);
    assert.deepEqual([booking.preservesBookedDuration, booking.patientChecked], [false, false]);
    const starts = booking.slots.map(({ time }) => time);
    assert.deepEqual([starts.at(0), starts.at(-1), starts.length], ["09:30", "11:30", 9]);
    const moving = await readAvailability(
      practice.admin,
      { ...where, appointmentTypeId: null, appointmentId: id },
      practice.reader,
    );
    assert.ok(moving.ok);
    assert.deepEqual([moving.slots.at(0)?.time, moving.slots.length], ["09:00", 11]);
  });

  void it("says why a dragged visit cannot land", async () => {
    const id = await visit("09:00");
    const other = await addPatient(practice, "Sam Example");
    const there = await bookVisit(practice, {
      patientId: other,
      providerId: morgan,
      locationId: practice.tampaId,
      appointmentTypeId: typeId,
      time: "11:00",
    });
    const place = async (startsAt: string, providerId = morgan, locationId = practice.tampaId) => {
      const result = await canPlaceAppointment(
        practice.admin,
        { appointmentId: id, providerId, locationId, startsAt },
        practice.reader,
      );
      assert.ok(result.ok);
      return result.placeable ? "fits" : [result.refusal, result.conflictId];
    };
    assert.equal(await place("2027-01-06T10:00:00-05:00"), "fits");
    assert.equal(await place("2027-01-06T09:15:00-05:00"), "fits");
    assert.deepEqual(await place("2027-01-06T10:45:00-05:00"), ["slot_booked", there]);
    assert.deepEqual(await place("2027-01-06T13:00:00-05:00"), ["outside_hours", undefined]);
    assert.deepEqual(await place("2027-01-04T09:00:00-05:00"), ["in_past", undefined]);
    assert.equal(await place("2027-01-06T10:00:00-05:00", riley, practice.lutzId), "fits");
  });

  void it("remembers whose week a person opened, for that person only", async () => {
    const week = async (actor = practice.admin) => readWeekProvider(actor, practice.reader);
    assert.deepEqual(await week(), { ok: true, providerId: morgan, remembered: false });
    assert.deepEqual(await saveWeekProvider(practice.admin, riley, practice.reader), {
      ok: true,
      providerId: riley,
    });
    assert.deepEqual(await week(), { ok: true, providerId: riley, remembered: true });
    await saveWeekProvider(practice.admin, morgan, practice.reader);
    assert.deepEqual(await week(), { ok: true, providerId: morgan, remembered: true });
    const colleague = await practice.medplum.staff();
    assert.deepEqual(await week(colleague), { ok: true, providerId: morgan, remembered: false });
  });

  void it("keeps one memory when two windows save at once", async () => {
    await Promise.all([
      saveWeekProvider(practice.admin, riley, practice.reader),
      saveWeekProvider(practice.admin, riley, practice.reader),
    ]);
    const kept = (await practice.medplum.records.all("Basic")).filter(
      ({ code }) => code.coding?.some((coding) => coding.code === "member-preference") === true,
    );
    assert.equal(kept.length, 1);
  });

  void it("shows nothing when it cannot be proven who saw it", async () => {
    await visit("09:00");
    // The evidence is the only thing a read writes.
    practice.medplum.interfere(async (request, forward) =>
      request.url.endsWith("/fhir/R4") ? new Response("{}", { status: 503 }) : forward(),
    );
    const day = await readDay(practice.admin, DAY, practice.reader);
    practice.medplum.interfere(null);
    assert.deepEqual(day, { ok: false, code: "unavailable" });
  });

  void it("shows a cancelled visit's time as open again", async () => {
    const id = await visit("09:00");
    await visitCommand(practice, {
      kind: "cancel",
      id,
      expectedVersion: "1",
      reason: "No longer needed",
    });
    const day = await readDay(practice.admin, DAY, practice.reader);
    assert.ok(day.ok);
    assert.deepEqual([day.providers[0].appointments, day.providers[0].openCount], [[], 3]);
  });
});
