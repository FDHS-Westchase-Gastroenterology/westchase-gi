import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { z } from "zod";

import { readMonthAvailability } from "@/domains/scheduling/server/calendar/month";
import { readAvailability } from "@/domains/scheduling/server/visits/availability";

import {
  addPatient,
  addProvider,
  addType,
  bookingOf,
  bookVisit,
  startPractice,
  visitCommand,
} from "../../support/practice";
import type { TestPractice } from "../../support/practice";

/* Open times are Medplum's own answer, checked against the records it was worked out from; a read
   refuses to answer when the two disagree. Here each time offered is then booked, and each time
   left out is tried, because an opening nobody can take is as wrong as one nobody is shown. */

const foundSchema = z.looseObject({ entry: z.array(z.unknown()) });

interface Case {
  readonly about: string;
  readonly date: string;
  /** Duration, minutes before, minutes after. */
  readonly timing: readonly [number, number, number];
  readonly interval: number;
  /** Windows on the weekday of the date, in minutes from midnight. */
  readonly windows: readonly (readonly [number, number])[];
  readonly booked?: readonly string[];
  readonly off?: readonly [number, number];
  readonly offered: readonly string[];
}

const CASES: readonly Case[] = [
  {
    about: "a plain morning",
    date: "2027-01-06",
    timing: [30, 0, 0],
    interval: 45,
    windows: [[540, 660]],
    offered: ["09:00", "09:15", "09:30", "09:45", "10:00", "10:15", "10:30"],
  },
  {
    about: "preparation on both sides of a visit",
    date: "2027-01-06",
    timing: [20, 10, 5],
    interval: 15,
    windows: [[540, 660]],
    booked: ["09:45"],
    offered: ["10:30"],
  },
  {
    about: "two windows that touch, which no visit spans",
    date: "2027-01-06",
    timing: [45, 0, 0],
    interval: 15,
    windows: [
      [540, 600],
      [600, 660],
    ],
    offered: ["09:00", "09:15", "10:00", "10:15"],
  },
  {
    about: "an hour off in the middle",
    date: "2027-01-06",
    timing: [30, 0, 10],
    interval: 30,
    windows: [[540, 720]],
    off: [600, 660],
    offered: ["09:00", "09:15", "11:00", "11:15"],
  },
  {
    about: "the night an hour is skipped",
    date: "2027-03-14",
    timing: [30, 0, 0],
    interval: 15,
    windows: [[60, 240]],
    offered: ["01:00", "01:15", "01:30", "01:45", "03:00", "03:15", "03:30"],
  },
  {
    about: "the night an hour comes twice",
    date: "2027-11-07",
    timing: [30, 0, 0],
    interval: 15,
    windows: [[0, 180]],
    offered: ["00:00", "00:15", "00:30", "00:45", "02:00", "02:15", "02:30"],
  },
  {
    about: "the last minutes of a day",
    date: "2027-01-06",
    timing: [30, 0, 0],
    interval: 45,
    windows: [[1380, 1440]],
    offered: ["23:00", "23:15", "23:30"],
  },
];

/** The office in Tampa keeps whatever hours a case needs. */
async function openAlways({ change, read, tampaId }: TestPractice): Promise<void> {
  const office = (await read()).offices.find(({ id }) => id === tampaId);
  await change({
    kind: "save_location_details",
    id: tampaId,
    expectedVersion: String(office?.detailsVersion),
    name: "Tampa",
    street: "1 Example Way",
    city: "Tampa",
    region: "FL",
    postal: "33600",
    mapsQuery: "1 Example Way, Tampa, FL",
    hours: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      openMinute: 0,
      closeMinute: 1440,
    })),
    keepBooked: false,
    dryRun: false,
  });
}

const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

void describe("open times", () => {
  let practice: TestPractice;
  beforeEach(async () => {
    practice = await startPractice();
  });

  for (const { about, date, timing, interval, windows, booked = [], off, offered } of CASES) {
    void it(`are the ones that can be booked: ${about}`, async () => {
      const [durationMinutes, bufferBeforeMinutes, bufferAfterMinutes] = timing;
      const locationId = practice.tampaId;
      await openAlways(practice);
      const appointmentTypeId = await addType(practice, {
        durationMinutes,
        bufferBeforeMinutes,
        bufferAfterMinutes,
      });
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      const providerId = await addProvider(practice, locationId, {
        hours: windows.map(([openMinute, closeMinute]) => ({
          locationId,
          weekday,
          openMinute,
          closeMinute,
        })),
      });
      await practice.change({
        kind: "set_booking_interval",
        id: practice.configurationId,
        expectedVersion: "1",
        minutes: interval,
      });
      if (off !== undefined) {
        await practice.change({
          kind: "add_time_off",
          id: providerId,
          startsOn: date,
          endsOn: date,
          allDay: false,
          startMinute: off[0],
          endMinute: off[1],
          reason: "personal",
          dryRun: false,
        });
      }
      const patientId = await addPatient(practice);
      const wanted = { patientId, providerId, locationId, appointmentTypeId, date };
      for (const time of booked) {
        // Each visit is there before the next one is looked for.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        await bookVisit(practice, { ...wanted, time });
      }
      const read = await readAvailability(
        practice.admin,
        { providerId, locationId, date, appointmentTypeId, appointmentId: null },
        practice.reader,
      );
      assert.ok(read.ok, JSON.stringify(read));
      assert.deepEqual(
        read.slots.map(({ time }) => time),
        offered,
      );
      const earliest = Math.max(0, Math.min(...windows.map(([from]) => from)) - 30);
      const latest = Math.min(1425, Math.max(...windows.map(([, until]) => until)) + 15);
      const another = await addPatient(practice, "Sam Example");
      const taken: string[] = [];
      for (let minute = earliest; minute <= latest; minute += 15) {
        const time = clock(minute);
        const booking = await bookingOf(practice, { ...wanted, patientId: another, time });
        // One try at a time: each needs the calendar as it was.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        const result = await visitCommand(practice, booking);
        if (!result.ok) continue;
        taken.push(time);
        await visitCommand(practice, {
          kind: "cancel",
          id: result.id,
          expectedVersion: result.version,
          reason: "Only trying",
        });
      }
      assert.deepEqual(taken, offered);
    });
  }

  void it("counts every start of a month too full for one answer", async () => {
    await openAlways(practice);
    const appointmentTypeId = await addType(practice, { durationMinutes: 15 });
    await addProvider(practice, practice.tampaId, {
      hours: Array.from({ length: 7 }, (_, weekday) => ({
        locationId: practice.tampaId,
        weekday,
        openMinute: 0,
        closeMinute: 1440,
      })),
    });
    await practice.change({
      kind: "set_booking_interval",
      id: practice.configurationId,
      expectedVersion: "1",
      minutes: 15,
    });
    const month = await readMonthAvailability(
      practice.admin,
      { month: "2027-03", appointmentTypeId, location: "tampa", patientId: null },
      practice.reader,
    );
    assert.ok(month.ok);
    const open = (date: string) => month.days.find((day) => day.date === date)?.open;
    // The clocks go forward on the 14th, a day of 23 hours.
    assert.deepEqual([open("2027-03-13"), open("2027-03-14"), open("2027-03-15")], [96, 92, 96]);
  });

  void it("are not shown at all when the calendar and Medplum disagree", async () => {
    const appointmentTypeId = await addType(practice);
    const providerId = await addProvider(practice, practice.tampaId);
    practice.medplum.interfere(async (request, forward) => {
      const response = await forward();
      if (!request.url.includes("/$find")) return response;
      const answer = foundSchema.parse(await response.json());
      return Response.json({ ...answer, entry: answer.entry.slice(1) });
    });
    const read = await readAvailability(
      practice.admin,
      {
        providerId,
        locationId: practice.tampaId,
        date: "2027-01-06",
        appointmentTypeId,
        appointmentId: null,
      },
      practice.reader,
    );
    practice.medplum.interfere(null);
    assert.deepEqual(read, { ok: false, code: "unavailable" });
  });
});
