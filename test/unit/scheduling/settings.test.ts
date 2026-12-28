import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import type { SettingsCommand } from "@/domains/scheduling/contract/settings-contracts";
import { executeSchedulingSettingsCommand } from "@/domains/scheduling/server/settings/command";
import { readSchedulingSettings } from "@/domains/scheduling/server/settings/settings-read";

import { workweek } from "../../../medplum/seeds/practice";
import {
  addPatient,
  addProvider,
  addType,
  bookVisit,
  startPractice,
  visitWith,
} from "../../support/practice";
import type { TestPractice } from "../../support/practice";

void describe("scheduling settings", () => {
  let practice: TestPractice;
  let typeId: string;
  let morgan: string;
  beforeEach(async () => {
    practice = await startPractice();
    typeId = await addType(practice);
    morgan = await addProvider(practice, practice.tampaId);
  });

  const read = async () => {
    const settings = await readSchedulingSettings(practice.admin, practice.reader);
    assert.ok(settings.ok);
    return settings;
  };
  const provider = async (id = morgan) => {
    const found = (await read()).providers.find((one) => one.id === id);
    assert.ok(found);
    return found;
  };
  const office = async (id = practice.tampaId) => {
    const found = (await read()).locations.find((one) => one.id === id);
    assert.ok(found);
    return found;
  };
  const code = async (command: SettingsCommand) => {
    const result = await practice.settings(command);
    return result.ok ? "saved" : result.code;
  };
  const visit = async (time = "09:00", date = "2027-01-06") =>
    bookVisit(practice, {
      patientId: await addPatient(practice),
      providerId: morgan,
      locationId: practice.tampaId,
      appointmentTypeId: typeId,
      date,
      time,
    });

  void it("adds a visit type at both offices and a provider who offers it", async () => {
    const { types, providers } = await practice.read();
    assert.deepEqual(
      types.map(({ id, name, services }) => ({ id, name, offices: services.size })),
      [{ id: typeId, name: "Office visit", offices: 2 }],
    );
    assert.deepEqual(
      providers.map(({ id, name, typeIds, hours }) => ({ id, name, typeIds, days: hours.length })),
      [{ id: morgan, name: "Morgan Sample", typeIds: [typeId], days: 5 }],
    );
  });

  void it("refuses staff who do not administer the practice, and a stale screen", async () => {
    const staff = await practice.medplum.staff("staff", "Robin Example");
    const { profileVersion, name, credentials } = await provider();
    const command = {
      kind: "set_provider_profile",
      id: morgan,
      expectedVersion: profileVersion,
      name: "Morgan Q Sample",
      credentials,
      bookable: true,
    } as const;
    const refused = await executeSchedulingSettingsCommand(staff, {
      idempotencyKey: randomUUID(),
      command,
    });
    assert.equal("code" in refused && refused.code, "forbidden");
    assert.equal((await provider()).name, name);
    assert.equal(await code(command), "saved");
    assert.equal(await code({ ...command, name: "Another" }), "stale_version");
    assert.equal((await provider()).name, "Morgan Q Sample");
  });

  void it("lets one of two administrators win", async () => {
    const { profileVersion, credentials } = await provider();
    const rename = async (name: string) =>
      code({
        kind: "set_provider_profile",
        id: morgan,
        expectedVersion: profileVersion,
        name,
        credentials,
        bookable: true,
      });
    const results = await Promise.all([rename("One"), rename("Two")]);
    assert.deepEqual(results.toSorted(), ["saved", "stale_version"]);
  });

  void it("starts new weekly hours on a day and keeps the ones before it", async () => {
    const { hoursVersion } = await provider();
    await practice.change({
      kind: "set_provider_weekly_hours",
      id: morgan,
      expectedVersion: hoursVersion,
      startsOn: "2027-02-01",
      hours: workweek(780, 960).map((day) => ({ ...day, locationId: practice.lutzId })),
      keepBooked: false,
      dryRun: false,
    });
    const { hours } = await provider();
    const wednesday = hours
      .filter(({ weekday }) => weekday === 3)
      .toSorted((a, b) => a.openMinute - b.openMinute)
      .map(({ locationId, openMinute, validTo }) => [
        locationId === practice.tampaId ? "tampa" : "lutz",
        openMinute,
        validTo,
      ]);
    assert.deepEqual(wednesday, [
      ["tampa", 540, "2027-01-31"],
      ["lutz", 780, null],
    ]);
    // Both periods can be booked, each at its own office.
    await visit("09:00", "2027-01-27");
    await assert.rejects(visit("09:00", "2027-02-03"), /time_unavailable/u);
    const later = await bookVisit(practice, {
      patientId: await addPatient(practice, "Sam Example"),
      providerId: morgan,
      locationId: practice.lutzId,
      appointmentTypeId: typeId,
      date: "2027-02-03",
      time: "13:00",
    });
    assert.equal((await visitWith(practice, later)).officeId, practice.lutzId);
  });

  void it("says which visits new hours would strand before it saves them", async () => {
    const id = await visit("11:00");
    const command = {
      kind: "set_provider_weekly_hours",
      id: morgan,
      expectedVersion: (await provider()).hoursVersion,
      startsOn: "2027-01-05",
      hours: workweek(540, 600).map((day) => ({ ...day, locationId: practice.tampaId })),
      keepBooked: false,
      dryRun: true,
    } as const;
    const preview = await practice.settings(command);
    assert.deepEqual(
      preview.conflicts?.map((one) => one.id),
      [id],
    );
    assert.equal((await provider()).hoursVersion, command.expectedVersion);
    const refused = await practice.settings({ ...command, dryRun: false });
    assert.equal("code" in refused && refused.code, "schedule_in_use");
    await practice.change({ ...command, dryRun: false, keepBooked: true });
    const { needsNewTime } = await read();
    assert.deepEqual(
      needsNewTime.map((one) => [one.id, one.reason]),
      [[id, "outside_hours"]],
    );
    assert.equal((await visitWith(practice, id)).status, "scheduled");
  });

  void it("takes days off out of the calendar and gives them back", async () => {
    const id = await visit();
    const off = {
      kind: "add_time_off",
      id: morgan,
      startsOn: "2027-01-06",
      endsOn: "2027-01-07",
      allDay: true,
      startMinute: null,
      endMinute: null,
      reason: "conference",
      dryRun: false,
    } as const;
    const saved = await practice.change(off);
    assert.deepEqual(
      saved.conflicts?.map((one) => one.id),
      [id],
    );
    const { timeOff } = await provider();
    assert.deepEqual(
      timeOff.map(({ reason, allDay }) => [reason, allDay]),
      [["conference", true]],
    );
    assert.deepEqual(
      (await read()).needsNewTime.map(({ reason }) => reason),
      ["time_off"],
    );
    await assert.rejects(visit("10:00"), /time_unavailable/u);
    await practice.change({ kind: "remove_time_off", id: morgan, timeOffId: timeOff[0].id });
    await visit("10:00");
    assert.deepEqual((await read()).needsNewTime, []);
  });

  void it("closes an office for some days and opens it again", async () => {
    const id = await visit();
    await practice.change({
      kind: "add_location_closure",
      id: practice.tampaId,
      closedOn: "2027-01-06",
      closedThrough: "2027-01-07",
      note: "Fictional holiday",
      dryRun: false,
    });
    const { closures } = await office();
    assert.deepEqual(
      closures.map(({ closedOn, note }) => [closedOn, note]),
      [
        ["2027-01-06", "Fictional holiday"],
        ["2027-01-07", "Fictional holiday"],
      ],
    );
    assert.deepEqual(
      (await read()).needsNewTime.map((one) => [one.id, one.reason]),
      [[id, "office_closed"]],
    );
    await assert.rejects(visit("10:00"), /location_closed|time_unavailable/u);
    await practice.change({
      kind: "remove_location_closure",
      id: practice.tampaId,
      closureIds: closures.map((one) => one.id),
    });
    await visit("10:00");
  });

  void it("moves the hours that follow an office with it", async () => {
    const { hoursVersion } = await provider();
    await practice.change({
      kind: "set_provider_weekly_hours",
      id: morgan,
      expectedVersion: hoursVersion,
      startsOn: "2027-01-05",
      hours: workweek(480, 1020).map((day) => ({
        ...day,
        locationId: practice.tampaId,
        followsOffice: true,
      })),
      keepBooked: false,
      dryRun: false,
    });
    const { detailsVersion, name } = await office();
    const saved = await practice.change({
      kind: "save_location_details",
      id: practice.tampaId,
      expectedVersion: detailsVersion,
      name,
      street: "1 Example Way",
      city: "Tampa",
      region: "FL",
      postal: "33600",
      mapsQuery: "1 Example Way, Tampa, FL",
      hours: workweek(600, 900),
      keepBooked: false,
      dryRun: false,
    });
    assert.deepEqual(
      saved.adjusted?.map(({ providerId }) => providerId),
      [morgan],
    );
    const now = (await provider()).hours.filter(({ validTo }) => validTo === null);
    assert.deepEqual(
      [...new Set(now.map(({ openMinute, closeMinute }) => `${openMinute}-${closeMinute}`))],
      ["600-900"],
    );
  });

  void it("changes a type, its order and who offers it", async () => {
    const riley = await addProvider(practice, practice.lutzId, { name: "Riley Sample" });
    const second = await addType(practice, { name: "Follow-up", providerIds: [morgan] });
    const listed = async () => (await read()).types.map(({ name }) => name);
    assert.deepEqual(await listed(), ["Office visit", "Follow-up"]);
    const type = (await read()).types.find(({ id }) => id === second);
    assert.ok(type);
    await practice.change({
      kind: "reorder_appointment_types",
      id: second,
      expectedVersion: type.version,
      position: 1,
    });
    assert.deepEqual(await listed(), ["Follow-up", "Office visit"]);
    assert.deepEqual((await provider(riley)).typeIds, [typeId]);
    await practice.change({
      kind: "set_provider_types",
      id: riley,
      expectedVersion: (await provider(riley)).typesVersion,
      typeIds: [second],
    });
    assert.deepEqual((await provider(riley)).typeIds, [second]);
  });

  void it("keeps a type somebody was booked for and deletes one nobody was", async () => {
    await visit();
    const unused = await addType(practice, { name: "Unused" });
    const { types } = await read();
    const versionOf = (id: string) => types.find((one) => one.id === id)?.version ?? "";
    assert.equal(
      await code({
        kind: "delete_appointment_type",
        id: typeId,
        expectedVersion: versionOf(typeId),
      }),
      "type_in_use",
    );
    await practice.change({
      kind: "delete_appointment_type",
      id: unused,
      expectedVersion: versionOf(unused),
    });
    assert.deepEqual(
      (await read()).types.map(({ id }) => id),
      [typeId],
    );
  });

  void it("retires a provider and restores them with their hours", async () => {
    await practice.change({
      kind: "retire_provider",
      id: morgan,
      expectedVersion: (await provider()).profileVersion,
    });
    await assert.rejects(visit(), /provider_unavailable/u);
    const { retiredProviders } = await read();
    const gone = retiredProviders.find(({ id }) => id === morgan);
    assert.ok(gone);
    await practice.change({
      kind: "restore_provider",
      id: morgan,
      expectedVersion: gone.profileVersion,
    });
    await visit();
  });

  void it("keeps one office open", async () => {
    const close = async (id: string) =>
      code({ kind: "retire_location", id, expectedVersion: (await office(id)).detailsVersion });
    assert.equal(await close(practice.lutzId), "saved");
    assert.equal(await close(practice.tampaId), "last_location");
  });

  void it("saves a booking interval for every type at once", async () => {
    await practice.change({
      kind: "set_booking_interval",
      id: practice.configurationId,
      expectedVersion: "1",
      minutes: 30,
    });
    assert.equal((await read()).practice.bookingIntervalMinutes, 30);
    await visit("09:30");
  });
});
