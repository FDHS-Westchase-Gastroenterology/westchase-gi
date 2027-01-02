import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type {
  DayHoursLocation,
  DayHoursProvider,
} from "@/domains/scheduling/contract/day-hours-contracts";
import {
  keepChoice,
  keepPast,
  movedTo,
  sameWindows,
  strandedIds,
  switchedOn,
  windowRange,
} from "@/portal/screens/schedule/day/hours/day-hours-model";
import type { HoursWindow } from "@/portal/screens/schedule/day/hours/day-hours-model";

const TAMPA: DayHoursLocation = {
  id: "loc-tampa",
  name: "Tampa",
  openMinute: 8 * 60,
  closeMinute: 17 * 60,
  closed: false,
};

const LUTZ: DayHoursLocation = {
  id: "loc-lutz",
  name: "Lutz",
  openMinute: 9 * 60,
  closeMinute: 16 * 60,
  closed: false,
};

const LOCATIONS = [TAMPA, LUTZ] as const;

const win = (open: number, close: number, locationId = TAMPA.id): HoursWindow => ({
  locationId,
  openMinute: open * 60,
  closeMinute: close * 60,
});

const PROVIDER: DayHoursProvider = {
  id: "prov-1",
  name: "Dr. Amir Awad",
  version: "1",
  windows: [win(8, 17)],
  weekly: [win(8, 17)],
  homeLocationId: TAMPA.id,
  usualWeekdays: [1, 2, 3],
  timeOff: [],
  bookings: [
    {
      id: "visit-open",
      locationId: TAMPA.id,
      startsAt: "2027-01-06T19:00:00.000Z", // 2:00 PM EST
      endsAt: "2027-01-06T20:00:00.000Z", // 3:00 PM EST
      status: "scheduled",
      patientName: "Pat Example",
      patientListName: "Example, Pat",
    },
    {
      id: "visit-done",
      locationId: TAMPA.id,
      startsAt: "2027-01-06T20:00:00.000Z", // 3:00 PM EST
      endsAt: "2027-01-06T21:00:00.000Z", // 4:00 PM EST
      status: "completed",
      patientName: "Sam Done",
      patientListName: "Done, Sam",
    },
  ],
};

void describe("day hours model", () => {
  void it("compares window sets structurally regardless of input order", () => {
    const morning = win(8, 12);
    const afternoon = win(13, 16, LUTZ.id);
    assert.equal(sameWindows([morning, afternoon], [afternoon, morning]), true);
    assert.equal(sameWindows([morning], [afternoon]), false);
    assert.equal(sameWindows([morning, afternoon], [morning]), false);
  });

  void it("preserves past intervals before the lock and joins touching windows at the same office", () => {
    const day = [win(8, 17)];
    assert.deepEqual(keepPast([win(10, 15)], day, 10 * 60), [win(8, 15)]);
    const moved = movedTo(day, LUTZ.id, LOCATIONS, 10 * 60);
    assert.deepEqual(moved, [win(10, 16, LUTZ.id)]);
    assert.deepEqual(keepPast(moved, day, 10 * 60), [win(8, 10), win(10, 16, LUTZ.id)]);
  });

  void it("clamps window drag bounds to office hours, neighbors, and lock without shrinking the window", () => {
    const windows = [win(8, 11), win(13, 16)];
    const span = { open: 7 * 60, close: 18 * 60 };
    assert.deepEqual(windowRange(windows, 0, windows[0], LOCATIONS, span, null), {
      open: 8 * 60,
      close: 13 * 60,
    });
    assert.deepEqual(windowRange(windows, 1, windows[1], LOCATIONS, span, 12 * 60), {
      open: 12 * 60,
      close: 17 * 60,
    });
    // A window that began before the lock keeps its own openMinute as its lower bound.
    assert.deepEqual(windowRange(windows, 0, windows[0], LOCATIONS, span, 10 * 60), {
      open: 8 * 60,
      close: 13 * 60,
    });
  });

  void it("derives keep choices safely when moving one end, turning off, or dropping a split window", () => {
    const single = [win(8, 17)];
    assert.deepEqual(keepChoice(single, [win(8, 14)], PROVIDER, "date", 3, null), {
      button: "Keep 5:00 PM",
      phrase: "keep the end at 5:00 PM",
    });
    assert.deepEqual(keepChoice(single, [], PROVIDER, "date", 3, null), {
      button: "Keep Dr. Awad working",
      phrase: "keep Dr. Awad working this day",
    });

    const split = [win(8, 12), win(13, 17)];
    // Removing one of two windows must not index past draft's length.
    assert.deepEqual(keepChoice(split, [split[0]], PROVIDER, "date", 3, null), {
      button: "Keep the hours",
      phrase: "keep the hours as they were",
    });
  });

  void it("identifies non-completed stranded bookings and turns providers on within office hours", () => {
    assert.deepEqual([...strandedIds(PROVIDER, [win(8, 14)])], ["visit-open"]);
    assert.deepEqual(switchedOn(PROVIDER, LOCATIONS, 10 * 60), [win(10, 17)]);
  });
});
