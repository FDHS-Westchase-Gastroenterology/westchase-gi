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

const PROVIDER: DayHoursProvider = {
  id: "prov-1",
  name: "Dr. Amir Awad",
  version: "1",
  windows: [{ locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 17 * 60 }],
  weekly: [{ locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 17 * 60 }],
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
    const morning: HoursWindow = { locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 12 * 60 };
    const afternoon: HoursWindow = {
      locationId: LUTZ.id,
      openMinute: 13 * 60,
      closeMinute: 16 * 60,
    };
    assert.equal(sameWindows([morning, afternoon], [afternoon, morning]), true);
    assert.equal(sameWindows([morning], [afternoon]), false);
    assert.equal(sameWindows([morning, afternoon], [morning]), false);
  });

  void it("preserves past intervals before the lock and joins touching windows at the same office", () => {
    const day: HoursWindow[] = [{ locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 17 * 60 }];
    const next: HoursWindow[] = [
      { locationId: TAMPA.id, openMinute: 10 * 60, closeMinute: 15 * 60 },
    ];
    assert.deepEqual(keepPast(next, day, 10 * 60), [
      { locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 15 * 60 },
    ]);
    const moved = movedTo(day, LUTZ.id, LOCATIONS, 10 * 60);
    assert.deepEqual(moved, [{ locationId: LUTZ.id, openMinute: 10 * 60, closeMinute: 16 * 60 }]);
    assert.deepEqual(keepPast(moved, day, 10 * 60), [
      { locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 10 * 60 },
      { locationId: LUTZ.id, openMinute: 10 * 60, closeMinute: 16 * 60 },
    ]);
  });

  void it("clamps window drag bounds to office hours, neighbors, and lock without shrinking the window", () => {
    const windows: HoursWindow[] = [
      { locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 11 * 60 },
      { locationId: TAMPA.id, openMinute: 13 * 60, closeMinute: 16 * 60 },
    ];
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
    const single: HoursWindow[] = [
      { locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 17 * 60 },
    ];
    const shorter: HoursWindow[] = [
      { locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 14 * 60 },
    ];
    assert.deepEqual(keepChoice(single, shorter, PROVIDER, "date", 3, null), {
      button: "Keep 5:00 PM",
      phrase: "keep the end at 5:00 PM",
    });
    assert.deepEqual(keepChoice(single, [], PROVIDER, "date", 3, null), {
      button: "Keep Dr. Awad working",
      phrase: "keep Dr. Awad working this day",
    });

    const split: HoursWindow[] = [
      { locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 12 * 60 },
      { locationId: TAMPA.id, openMinute: 13 * 60, closeMinute: 17 * 60 },
    ];
    // Removing one of two windows must not index past draft's length.
    assert.deepEqual(keepChoice(split, [split[0]], PROVIDER, "date", 3, null), {
      button: "Keep the hours",
      phrase: "keep the hours as they were",
    });
  });

  void it("identifies non-completed stranded bookings and turns providers on within office hours", () => {
    const draft: HoursWindow[] = [
      { locationId: TAMPA.id, openMinute: 8 * 60, closeMinute: 14 * 60 },
    ];
    assert.deepEqual([...strandedIds(PROVIDER, draft)], ["visit-open"]);
    assert.deepEqual(switchedOn(PROVIDER, LOCATIONS, 10 * 60), [
      { locationId: TAMPA.id, openMinute: 10 * 60, closeMinute: 17 * 60 },
    ]);
  });
});
