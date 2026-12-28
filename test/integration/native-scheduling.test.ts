import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { z } from "zod";

import { tokenFor } from "@/platform/medplum/clients";
import { hasResourceType } from "@/platform/medplum/fhir";
import type { Appointment, Slot } from "@/platform/medplum/fhir";
import { medplumBaseUrl } from "@/platform/medplum/settings";

import {
  addPatient,
  addProvider,
  addType,
  bookVisit,
  startPractice,
  visitCommand,
  visitWith,
} from "../support/practice";
import type { TestPractice } from "../support/practice";

/* The app books visits in its own transaction, so that the request, the receipt and the audit event
   are saved with them. What it leaves on the calendar has to be what Medplum's own operations
   leave, or its `$find` would read the two differently. Only the pinned server has those
   operations: MEDPLUM_TEST_BASE_URL names it. */
if (process.env.MEDPLUM_TEST_BASE_URL === undefined) {
  throw new Error("MEDPLUM_TEST_BASE_URL must name the pinned Medplum server");
}

const bundleSchema = z.object({ entry: z.array(z.object({ resource: z.unknown() })).optional() });

/** A slot by where its time lies in the visit, in minutes. */
const shapeOf = (
  { schedule, status, start, end, extension, comment }: Slot,
  visitStart: string,
) => ({
  schedule: schedule.reference,
  status,
  from: (Date.parse(start) - Date.parse(visitStart)) / 60_000,
  until: (Date.parse(end) - Date.parse(visitStart)) / 60_000,
  comment,
  capacity: extension?.find(({ url }) => url.endsWith("/SchedulingSlotCapacity"))?.valuePositiveInt,
});
const inOrder = (slots: readonly Slot[], visitStart: string) =>
  slots
    .map((slot) => shapeOf(slot, visitStart))
    .toSorted((a, b) =>
      `${a.schedule}|${a.from + 1000}`.localeCompare(`${b.schedule}|${b.from + 1000}`),
    );

void describe("Medplum's own scheduling operations", () => {
  let practice: TestPractice;
  let typeId: string;
  let providerId: string;
  let schedules: readonly string[];
  beforeEach(async () => {
    practice = await startPractice();
    typeId = await addType(practice, { bufferBeforeMinutes: 5, bufferAfterMinutes: 10 });
    providerId = await addProvider(practice, practice.tampaId);
    const { providers, offices } = await practice.read();
    const office = offices.find(({ id }) => id === practice.tampaId);
    schedules = [providers[0].calendar.id, office?.schedule.id ?? ""].map((id) => `Schedule/${id}`);
  });

  const call = async (path: string, body?: unknown) => {
    const response = await fetch(new URL(`fhir/R4/${path}`, medplumBaseUrl()), {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${await tokenFor("scheduling")}`,
        "content-type": "application/fhir+json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const answer: unknown = await response.json();
    return { status: response.status, answer };
  };
  /** What `$find` proposes on the morning of 6 January. */
  const proposals = async () => {
    const { types, providers } = await practice.read();
    const service = types[0].services.get(practice.tampaId);
    const query = new URLSearchParams([
      ["start", "2027-01-06T05:00:00Z"],
      ["end", "2027-01-07T05:00:00Z"],
      ["service-type-reference", `HealthcareService/${service?.id ?? ""}`],
      ...[`Schedule/${providers[0].periods[0].id}`, ...schedules].map((one) => ["schedule", one]),
    ]);
    const { answer } = await call(`Appointment/$find?${query}`);
    const { entry = [] } = bundleSchema.parse(answer);
    return entry.map(({ resource }) => {
      assert.ok(hasResourceType(resource, "Appointment"));
      return resource;
    });
  };
  const bookNatively = async (appointment: Appointment) =>
    call("Appointment/$book", {
      resourceType: "Parameters",
      parameter: [{ name: "appointment", resource: appointment }],
    });
  const bookHere = async (time: string) =>
    bookVisit(practice, {
      patientId: await addPatient(practice),
      providerId,
      locationId: practice.tampaId,
      appointmentTypeId: typeId,
      time,
    });
  void it("leave the calendar as the app's own booking does", async () => {
    const visit = await visitWith(practice, await bookHere("10:00"));
    const own = await practice.medplum.records.all("Slot");
    // The next time that is open. The app would not read a visit it did not book itself.
    const [proposed] = await proposals();
    const booked = await bookNatively(proposed);
    assert.equal(booked.status, 201, JSON.stringify(booked.answer));
    const native = (await practice.medplum.records.all("Slot")).filter(
      ({ id, schedule }) =>
        !own.some((slot) => slot.id === id) && schedules.includes(schedule.reference ?? ""),
    );
    assert.ok(native.length > 0);
    assert.deepEqual(inOrder(own, visit.startsAt), inOrder(native, proposed.start ?? ""));
  });

  void it("cannot take a time the app holds, and can once it is cancelled", async () => {
    const [proposed] = await proposals();
    const start = proposed.start ?? "";
    const time = new Date(start).toLocaleTimeString("en-GB", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
    });
    const id = await bookHere(time);
    assert.equal(
      (await proposals()).some((one) => one.start === start),
      false,
    );
    assert.equal((await bookNatively(proposed)).status, 400);
    await visitCommand(practice, {
      kind: "cancel",
      id,
      expectedVersion: "1",
      reason: "No longer needed",
    });
    assert.equal((await bookNatively(proposed)).status, 201);
  });
});
