import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, describe, it } from "node:test";

import { readDay, readWeek } from "@/domains/scheduling/server/calendar/grid";
import {
  readMonthAvailability,
  readMonthSummary,
} from "@/domains/scheduling/server/calendar/month";
import { AUTH_READ_DEADLINE_MS, PAGE_READ_DEADLINE_MS } from "@/platform/http/bounded-reads";
import { recordAccess } from "@/platform/medplum/access-evidence";

import {
  addPatient,
  addProvider,
  addType,
  bookingOf,
  startPractice,
  visitCommand,
} from "../support/practice";
import type { TestPractice } from "../support/practice";

/* The heaviest pages of the Schedule in a month that is booked out, against the time a page has.
   Each page also stores who saw it before it is shown, and that is part of what is measured. */
if (process.env.MEDPLUM_TEST_BASE_URL === undefined) {
  throw new Error("MEDPLUM_TEST_BASE_URL must name the pinned Medplum server");
}

const TIMES = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"];
/** Every weekday in January 2027 that is still to come on the test's day. */
const DAYS = Array.from({ length: 27 }, (_, index) => index + 5)
  .filter((day) => ![0, 6].includes(new Date(Date.UTC(2027, 0, day)).getUTCDay()))
  .map((day) => `2027-01-${String(day).padStart(2, "0")}`);
const RUNS = 20;

/** How long the slowest of twenty takes but one, in milliseconds. */
async function slowest(work: () => Promise<unknown>): Promise<number> {
  const taken: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const start = performance.now();
    // One page at a time, as one person opens them.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await work();
    taken.push(performance.now() - start);
  }
  return Math.round(taken.toSorted((a, b) => a - b)[RUNS - 2]);
}

void describe("a month that is booked out", () => {
  let practice: TestPractice;
  let typeId: string;
  let providerIds: string[];

  before(async () => {
    practice = await startPractice();
    await practice.change({
      kind: "set_booking_interval",
      id: practice.configurationId,
      expectedVersion: "1",
      minutes: 30,
    });
    typeId = await addType(practice);
    providerIds = [];
    for (const name of ["Morgan Sample", "Riley Sample", "Jamie Sample"]) {
      // Each command names the version the one before it left.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      providerIds.push(await addProvider(practice, practice.tampaId, { name }));
    }
    const patients = await Promise.all(
      Array.from({ length: 3 }, async (_, index) => addPatient(practice, `Pat Example ${index}`)),
    );
    const { version } = await firstBooking();
    for (const date of DAYS) {
      for (const time of TIMES) {
        // Three at a time, one for each provider, as three people at the desk would.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        const saved = await Promise.all(
          providerIds.map(async (providerId, index) =>
            visitCommand(practice, {
              kind: "book",
              patientId: patients[index],
              providerId,
              locationId: practice.tampaId,
              appointmentTypeId: typeId,
              expectedTypeVersion: version,
              start: { date, time },
            }),
          ),
        );
        assert.ok(
          saved.every(({ ok }) => ok),
          JSON.stringify(saved),
        );
      }
    }
  });

  const firstBooking = async () => {
    const { expectedTypeVersion } = await bookingOf(practice, {
      patientId: randomUUID(),
      providerId: providerIds[0],
      locationId: practice.tampaId,
      appointmentTypeId: typeId,
      time: "09:00",
    });
    return { version: expectedTypeVersion };
  };

  const pages = {
    "a full day": async () => readDay(practice.admin, "2027-01-06", practice.reader),
    "a week of three providers": async () =>
      readWeek(practice.admin, { weekStart: "2027-01-10", providerIds }, practice.reader),
    "the month's counts": async () => readMonthSummary(practice.admin, "2027-01", practice.reader),
    "the month's open times": async () =>
      readMonthAvailability(
        practice.admin,
        { month: "2027-01", appointmentTypeId: typeId, location: "tampa", patientId: null },
        practice.reader,
      ),
  };
  for (const [page, read] of Object.entries(pages)) {
    void it(`shows ${page} well within the time a page has`, async (context) => {
      const answer = await read();
      assert.equal(answer.ok, true);
      const taken = await slowest(read);
      context.diagnostic(`${page}: ${taken} ms of ${PAGE_READ_DEADLINE_MS}`);
      assert.ok(taken < PAGE_READ_DEADLINE_MS / 4, `${page} took ${taken} ms`);
    });
  }

  void it("stores who saw a page without holding it up", async (context) => {
    const taken = await slowest(async () =>
      recordAccess(practice.admin.id, { action: "schedule.day", count: 18 }),
    );
    context.diagnostic(`access evidence: ${taken} ms of ${AUTH_READ_DEADLINE_MS}`);
    assert.ok(taken < AUTH_READ_DEADLINE_MS / 4, `the evidence took ${taken} ms`);
  });
});
