import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { nyEndOfDayMs, nyStartOfDayMs } from "@/domains/requests/contract/filters/received";
import { previousBusinessMorningBoundary, resolveFollowUpAt } from "@/platform/time/business-time";
import {
  clockLabel,
  hourOptions,
  joinTime,
  minuteOptions,
  timeParts,
  timeWithinDay,
} from "@/platform/time/record-card-time";
import { resolveAppointmentStart } from "@/platform/time/time";
import { practiceDate, practiceMinute } from "@/platform/time/week-calendar";

/* The practice keeps America/New_York time. In 2026 its clocks skip 2:00 to 3:00 AM on Sunday,
   March 8, and repeat 1:00 to 2:00 AM on Sunday, November 1. */

void describe("the practice clock", () => {
  void it("resolves a wall time to the one instant it names", () => {
    const cases = [
      ["2026-01-15", "09:00", "2026-01-15T14:00:00.000Z"],
      ["2026-07-15", "09:00", "2026-07-15T13:00:00.000Z"],
      ["2026-03-08", "01:30", "2026-03-08T06:30:00.000Z"],
      ["2026-03-08", "02:30", null],
      ["2026-03-08", "03:00", "2026-03-08T07:00:00.000Z"],
      ["2026-11-01", "01:30", null],
      ["2026-11-01", "02:00", "2026-11-01T07:00:00.000Z"],
      ["2026-02-30", "09:00", null],
    ] as const;
    for (const [date, time, instant] of cases)
      assert.equal(resolveAppointmentStart({ date, time }), instant, `${date} ${time}`);
  });

  void it("reads an instant as the practice's date and minute of the day", () => {
    assert.equal(practiceDate(new Date("2026-03-09T03:59:59Z")), "2026-03-08");
    assert.equal(practiceDate(new Date("2026-03-09T04:00:00Z")), "2026-03-09");
    assert.equal(practiceMinute("2026-03-09T04:00:00Z"), 0);
    assert.equal(practiceMinute("2026-11-01T05:30:00Z"), 90);
    assert.equal(practiceMinute("2026-11-01T06:30:00Z"), 90);
  });

  void it("bounds a day by its midnights, 23 or 25 hours apart when the clocks change", () => {
    assert.equal(nyStartOfDayMs("2026-03-08"), Date.parse("2026-03-08T05:00:00Z"));
    assert.equal(nyEndOfDayMs("2026-03-08"), Date.parse("2026-03-09T04:00:00Z") - 1);
    assert.equal(nyStartOfDayMs("2026-11-01"), Date.parse("2026-11-01T04:00:00Z"));
    assert.equal(nyEndOfDayMs("2026-11-01"), Date.parse("2026-11-02T05:00:00Z") - 1);
    assert.equal(nyStartOfDayMs("2026-02-30"), null);
  });

  void it("resolves a call-again choice against the practice's today", () => {
    const fridayAfternoon = new Date("2026-03-06T20:00:00Z");
    const cases = [
      [{ kind: "this_afternoon" }, "2026-03-06T18:00:00.000Z"],
      [{ kind: "tomorrow_morning" }, "2026-03-07T14:00:00.000Z"],
      // On a Friday, "Friday" is the next one: here, past the clock change.
      [{ kind: "friday" }, "2026-03-13T13:00:00.000Z"],
      [{ kind: "day", date: "2026-03-06" }, "2026-03-06T14:00:00.000Z"],
      [{ kind: "day", date: "2026-06-04" }, "2026-06-04T13:00:00.000Z"],
      // Refused: 91 days out, yesterday, no such date, and not a date.
      [{ kind: "day", date: "2026-06-05" }, null],
      [{ kind: "day", date: "2026-03-05" }, null],
      [{ kind: "day", date: "2026-02-30" }, null],
      [{ kind: "day", date: "tomorrow" }, null],
    ] as const;
    for (const [choice, instant] of cases)
      assert.equal(resolveFollowUpAt(choice, fridayAfternoon), instant, JSON.stringify(choice));
  });

  void it("finds 8:00 AM on the last business day before the practice's today", () => {
    const cases = [
      ["Tuesday reads Monday", "2026-03-10T15:00:00Z", "2026-03-09T12:00:00.000Z"],
      ["Monday reads Friday", "2026-03-09T15:00:00Z", "2026-03-06T13:00:00.000Z"],
      ["Sunday reads Friday", "2026-03-08T15:00:00Z", "2026-03-06T13:00:00.000Z"],
      ["Saturday reads Friday", "2026-03-07T15:00:00Z", "2026-03-06T13:00:00.000Z"],
      ["11:30 PM Monday is still Monday", "2026-03-10T03:30:00Z", "2026-03-06T13:00:00.000Z"],
    ] as const;
    for (const [name, now, boundary] of cases)
      assert.equal(previousBusinessMorningBoundary(new Date(now)).toISOString(), boundary, name);
  });

  void it("splits, joins, and validates every minute of the record-card clock", () => {
    assert.deepEqual(hourOptions("AM"), "12,1,2,3,4,5,6,7,8,9,10,11".split(","));
    assert.deepEqual(hourOptions("bad"), []);
    assert.equal(minuteOptions("PM", "9").length, 60);
    assert.deepEqual(minuteOptions("PM", "13"), []);
    for (let m = 0; m < 1440; m++) {
      const t = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      assert.equal(timeWithinDay(t), true, t);
      assert.equal(joinTime(timeParts(t)), t, t);
    }
    assert.equal(clockLabel("00:00"), "12:00 AM");
    assert.equal(clockLabel("12:05"), "12:05 PM");
    for (const invalid of ["", "12:99", "24:00", "9:00", "08:60"]) {
      assert.equal(timeWithinDay(invalid), false, invalid);
    }
    assert.equal(joinTime({ hour: "13", minute: "00", meridiem: "AM" }), "");
    assert.equal(joinTime({ hour: "9", minute: "00", meridiem: "XX" }), "");
  });
});
