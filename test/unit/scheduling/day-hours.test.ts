import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import type { DayHoursCommandInput } from "@/domains/scheduling/contract/day-hours-contracts";
import {
  executeDayHoursCommand,
  undoDayHoursChange,
} from "@/domains/scheduling/server/settings/day-hours";
import { readDayHours } from "@/domains/scheduling/server/settings/day-hours-read";

import {
  addPatient,
  addProvider,
  addType,
  bookVisit,
  startPractice,
  visitCommand,
} from "../../support/practice";
import type { TestPractice } from "../../support/practice";

const DAY = "2027-01-06";
const NEXT_WEEK = "2027-01-13";
const HOURS = { openMinute: 540, closeMinute: 720 };

void describe("one day's hours", () => {
  let practice: TestPractice;
  let typeId: string;
  let morgan: string;
  beforeEach(async () => {
    practice = await startPractice();
    typeId = await addType(practice);
    morgan = await addProvider(practice, practice.tampaId);
  });

  const day = async (date = DAY) => {
    const read = await readDayHours(practice.admin, date, practice.reader);
    assert.ok(read.ok);
    const provider = read.providers.find(({ id }) => id === morgan);
    assert.ok(provider);
    return provider;
  };
  const windows = async (date = DAY) =>
    (await day(date)).windows.map(({ locationId, openMinute, closeMinute }) => [
      locationId === practice.tampaId ? "tampa" : "lutz",
      openMinute,
      closeMinute,
    ]);
  const change = async (over: Partial<DayHoursCommandInput["command"]> = {}) =>
    executeDayHoursCommand(practice.admin, {
      idempotencyKey: randomUUID(),
      command: {
        providerId: morgan,
        date: DAY,
        scope: "date",
        windows: [{ locationId: practice.tampaId, openMinute: 600, closeMinute: 900 }],
        expectedVersion: (await day(over.date)).version,
        dryRun: false,
        ...over,
      },
    });
  const changed = async (over: Partial<DayHoursCommandInput["command"]> = {}) => {
    const saved = await change(over);
    assert.ok(saved.ok, JSON.stringify(saved));
    return { changeId: saved.changeId ?? "", version: saved.version };
  };
  const undo = async (changeId: string, expectedVersion: string) =>
    undoDayHoursChange(practice.admin, {
      idempotencyKey: randomUUID(),
      changeId,
      expectedVersion,
    });
  const visitAt = async (time: string, date = DAY) =>
    bookVisit(practice, {
      patientId: await addPatient(practice),
      providerId: morgan,
      locationId: practice.tampaId,
      appointmentTypeId: typeId,
      date,
      time,
    });

  void it("moves one day's hours, books by them, and takes them back", async () => {
    const { changeId, version } = await changed();
    assert.deepEqual(await windows(), [["tampa", 600, 900]]);
    assert.deepEqual(await windows(NEXT_WEEK), [["tampa", 540, 720]]);
    await assert.rejects(visitAt("09:00"), /time_unavailable/u);
    assert.equal((await undo(changeId, version)).ok, true);
    assert.deepEqual(await windows(), [["tampa", 540, 720]]);
    await visitAt("09:00");
    const again = await undo(changeId, (await day()).version);
    assert.equal("code" in again && again.code, "stale_version");
  });

  void it("sends a provider to the other office for a day, or home", async () => {
    await changed({ windows: [{ locationId: practice.lutzId, ...HOURS }] });
    assert.deepEqual(await windows(), [["lutz", 540, 720]]);
    await changed({ windows: [] });
    assert.deepEqual(await windows(), []);
    assert.deepEqual(await windows(NEXT_WEEK), [["tampa", 540, 720]]);
  });

  void it("moves a weekday from a day on and takes it back", async () => {
    const { changeId, version } = await changed({ scope: "weekday_from" });
    assert.deepEqual(await windows(), [["tampa", 600, 900]]);
    assert.deepEqual(await windows(NEXT_WEEK), [["tampa", 600, 900]]);
    assert.deepEqual(await windows("2027-01-07"), [["tampa", 540, 720]]);
    assert.equal((await undo(changeId, version)).ok, true);
    assert.deepEqual(await windows(NEXT_WEEK), [["tampa", 540, 720]]);
  });

  void it("previews a change without saving it", async () => {
    const before = await day();
    const preview = await change({ dryRun: true });
    assert.ok(preview.ok);
    assert.deepEqual([preview.dryRun, preview.openCount], [true, 5]);
    assert.deepEqual(await day(), before);
  });

  void it("names the visits a shorter day would strand", async () => {
    const id = await visitAt("09:00");
    const refused = await change();
    assert.ok(!refused.ok && refused.code === "schedule_in_use" && "conflicts" in refused);
    assert.deepEqual(
      refused.conflicts.map((conflict) => conflict.id),
      [id],
    );
    assert.deepEqual(await windows(), [["tampa", 540, 720]]);
  });

  void it("does not undo longer hours somebody was booked in since", async () => {
    const { changeId, version } = await changed();
    const id = await visitAt("13:00");
    const refused = await undo(changeId, version);
    assert.equal("code" in refused && refused.code, "schedule_in_use");
    await visitCommand(practice, {
      kind: "cancel",
      id,
      expectedVersion: "1",
      reason: "No longer needed",
    });
    assert.equal((await undo(changeId, version)).ok, true);
  });

  void it("refuses a day somebody else changed, and one that is over", async () => {
    const { version } = await day();
    await changed();
    const stale = await change({ expectedVersion: version });
    assert.equal("code" in stale && stale.code, "stale_version");
    const past = await change({ date: "2027-01-01" });
    assert.equal("code" in past && past.code, "invalid_command");
  });

  void it("changes the rest of today and nothing of its past", async () => {
    const today = "2027-01-04";
    const morning = { locationId: practice.tampaId, openMinute: 540, closeMinute: 960 };
    const rewritten = await change({ date: today, windows: [{ ...morning, openMinute: 630 }] });
    assert.equal("code" in rewritten && rewritten.code, "hours_in_past");
    await changed({ date: today, windows: [morning] });
    assert.deepEqual(await windows(today), [["tampa", 540, 960]]);
  });

  void it("is for administrators", async () => {
    const staff = await practice.medplum.staff();
    assert.deepEqual(await readDayHours(staff, DAY, practice.reader), {
      ok: false,
      code: "forbidden",
    });
    const refused = await executeDayHoursCommand(staff, {
      idempotencyKey: randomUUID(),
      command: {
        providerId: morgan,
        date: DAY,
        scope: "date",
        windows: [],
        expectedVersion: (await day()).version,
        dryRun: false,
      },
    });
    assert.equal("code" in refused && refused.code, "forbidden");
  });

  void it("shows who is booked and how the day compares with the week", async () => {
    await visitAt("09:00");
    const { bookings, weekly, homeLocationId, usualWeekdays } = await day();
    assert.deepEqual(
      bookings.map(({ patientName, status }) => [patientName, status]),
      [["Pat Example", "scheduled"]],
    );
    assert.deepEqual(weekly, [{ locationId: practice.tampaId, ...HOURS }]);
    assert.equal(homeLocationId, practice.tampaId);
    assert.deepEqual(usualWeekdays, [1, 2, 3, 4, 5]);
  });
});
