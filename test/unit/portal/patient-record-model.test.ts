import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PatientVisit } from "@/domains/patients/contract";
import {
  isToday,
  nextVisit,
  visitGroups,
  visitWhen,
  visitWord,
} from "@/portal/screens/schedule/records/patient-record-model";

const visit = (
  id: string,
  startsAt: string,
  endsAt: string,
  status: PatientVisit["status"],
): PatientVisit => ({
  id,
  startsAt,
  endsAt,
  status,
  version: "1",
  sourceRequestId: null,
  providerId: "prov-1",
  providerName: "Dr. Amir Awad",
  locationId: "loc-1",
  locationName: "Tampa",
  appointmentTypeId: "type-1",
  appointmentTypeName: "Follow-up",
});

void describe("patient record model", () => {
  void it("splits visits and formats today wording deterministically against one practice date", () => {
    const today = "2027-01-06";
    const pastEarly = visit(
      "past-1",
      "2027-01-03T15:00:00.000Z",
      "2027-01-03T16:00:00.000Z",
      "completed",
    );
    const pastLate = visit(
      "past-2",
      "2027-01-05T15:00:00.000Z",
      "2027-01-05T16:00:00.000Z",
      "completed",
    );
    const onToday = visit(
      "today-1",
      "2027-01-06T16:00:00.000Z",
      "2027-01-06T17:00:00.000Z",
      "scheduled",
    );
    const future = visit(
      "future-1",
      "2027-01-08T14:00:00.000Z",
      "2027-01-08T15:00:00.000Z",
      "scheduled",
    );

    const groups = visitGroups([future, pastEarly, onToday, pastLate], today);
    assert.deepEqual(
      groups.upcoming.map((item) => item.id),
      ["today-1", "future-1"],
    );
    assert.deepEqual(
      groups.earlier.map((item) => item.id),
      ["past-2", "past-1"],
    );

    assert.equal(isToday(onToday, today), true);
    assert.equal(isToday(future, today), false);
    assert.equal(visitWord(onToday, today), null);
    assert.equal(visitWord(future, today), "Booked");
    assert.equal(visitWord(pastLate, today), "Done");
    assert.match(visitWhen(onToday, today), /^Today · /u);
    assert.match(nextVisit(onToday, today), /^Today, .* with Dr\. Awad · Tampa$/u);
    // Moving practice midnight forward flips yesterday's visit consistently everywhere.
    assert.equal(isToday(onToday, "2027-01-07"), false);
    assert.equal(visitWord(onToday, "2027-01-07"), "Booked");
  });
});
