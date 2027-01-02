import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { APPOINTMENT_ACTIONS } from "@/domains/activity/contract/activity-contracts";
import type { ActivityFilters, ActivityRow } from "@/domains/activity/contract/activity-contracts";
import { AUDIT_ACTIONS, RELEASE_AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { readActivity } from "@/domains/activity/server/activity";
import { codesFor } from "@/domains/activity/server/listed-actions";
import { readTechnicalRecord } from "@/domains/activity/server/technical-record";
import { addRecipient } from "@/domains/notifications/server/recipients";
import { patientCommandInputSchema } from "@/domains/patients/contract";
import type { PatientCommandInput } from "@/domains/patients/contract";
import { addNote } from "@/domains/requests/server/commands";
import { appointmentCommandInputSchema } from "@/domains/scheduling/contract/commands";
import { schedulingSettingsCommandInputSchema } from "@/domains/scheduling/contract/settings-contracts";
import {
  executeDayHoursCommand,
  undoDayHoursChange,
} from "@/domains/scheduling/server/settings/day-hours";
import { readDayHours } from "@/domains/scheduling/server/settings/day-hours-read";
import { recordSignIn, setStaffTour } from "@/domains/staff/server/own-account";
import { recordAccess } from "@/platform/medplum/access-evidence";
import type { FhirReader } from "@/platform/medplum/search";

import { auditEvents, failing } from "../../support/medplum";
import type { TestStaff } from "../../support/medplum";
import {
  addPatient,
  addProvider,
  addType,
  bookVisit,
  patientCommand as runPatientCommand,
  setClock,
  setOfficeHours,
  startPractice,
  visitCommand,
} from "../../support/practice";
import type { AppointmentCommand, TestPractice } from "../../support/practice";
import { decideRequest, NOT_ACTIONABLE, takeRequest } from "../../support/requests";

/* One busy morning at a fictional practice, and what everybody on its staff can then read of it.
   Nothing here changes the morning, so every test reads the same log. */

const NOW = new Date("2027-01-04T15:59:00Z");

let practice: TestPractice;
let alex: TestStaff;
let robin: TestStaff;
let asStaff: FhirReader;
let asAdmin: FhirReader;
let morgan: string;
let riley: string;
let nunez: string;
let visit: string;
let request: string;
let minute = 0;

const LATEST = [
  "Alex Example signed in",
  "Robin Example signed in",
  "Robin Example prepared a print packet of 1 request",
];

/** Actions the log leaves out on purpose. One that is neither here nor in the log fails below. */
const TECHNICAL_ACTIONS: readonly string[] = [
  AUDIT_ACTIONS.AUDIT_EXTERNAL_OUTCOME,
  AUDIT_ACTIONS.RECIPIENTS_TEST_SEND,
  AUDIT_ACTIONS.RECOVERY_REVIEW,
  AUDIT_ACTIONS.RECOVERY_SWEEP,
  AUDIT_ACTIONS.STAFF_PASSWORD_RESET_REQUEST,
  ...Object.values(RELEASE_AUDIT_ACTIONS),
];

/** Every command `kind` literal declared in a command input schema's discriminated union. */
const commandKinds = (
  union: Readonly<{ options: readonly Readonly<{ shape: { kind: { value: string } } }>[] }>,
) => union.options.map((option) => option.shape.kind.value);

/** Every change of the morning is a minute after the one before it. */
const next = () => {
  minute += 1;
  setClock(new Date(Date.UTC(2027, 0, 4, 15, minute)).toISOString());
};

type Page = Extract<Awaited<ReturnType<typeof readActivity>>, { readonly ok: true }>;

async function page(
  viewer: TestStaff,
  filters: ActivityFilters = {},
  over: { readonly cursor?: Page["nextCursor"]; readonly limit?: number } = {},
): Promise<Page> {
  const read = await readActivity(
    viewer,
    { filters, cursor: null, ...over },
    viewer.role === "admin" ? asAdmin : asStaff,
    NOW,
  );
  assert.ok(read.ok, JSON.stringify(read));
  return read;
}

const said = ({ rows }: { readonly rows: readonly ActivityRow[] }) =>
  rows.map((row) => `${row.actor} ${row.sentence}`);

const patientCommand = async (command: PatientCommandInput["command"]) => {
  next();
  const saved = await runPatientCommand(practice, command);
  assert.ok(saved.ok, JSON.stringify(saved));
  return saved.version;
};

const visitStep = async (command: AppointmentCommand) => {
  next();
  const saved = await visitCommand(practice, command);
  assert.ok(saved.ok, JSON.stringify(saved));
  return saved.version;
};

void describe("the activity log", () => {
  before(async () => {
    minute = 0;
    practice = await startPractice();
    alex = practice.admin;
    robin = await practice.medplum.staff("staff", "Robin Example");
    [asStaff, asAdmin] = await Promise.all([
      practice.medplum.readerAs("staff"),
      practice.medplum.readerAs("portal-administrator"),
    ]);
    const { tampaId } = practice;

    const typeId = await addType(practice);
    next();
    morgan = await addProvider(practice, tampaId);
    next();
    riley = await addProvider(practice, tampaId, { name: "Riley Sample" });
    next();
    nunez = await addPatient(practice, "Zoë García-Núñez", { phone: "813-555-0101" });
    const corrected = await patientCommand({
      kind: "update",
      patientId: nunez,
      expectedVersion: "1",
      patient: { name: "Zoë García-Núñez", phone: "813-555-0199" },
    });

    next();
    visit = await bookVisit(practice, {
      patientId: nunez,
      providerId: morgan,
      locationId: tampaId,
      appointmentTypeId: typeId,
      time: "09:00",
    });
    const { types } = await practice.read();
    const moved = await visitStep({
      kind: "reschedule",
      id: visit,
      expectedVersion: "1",
      expectedTypeVersion: String(types[0]?.version),
      providerId: riley,
      locationId: tampaId,
      appointmentTypeId: typeId,
      start: { date: "2027-01-06", time: "10:00" },
    });
    const cancelled = await visitStep({
      kind: "cancel",
      id: visit,
      expectedVersion: moved,
      reason: "Fictional words nobody may find in the log",
    });
    await visitStep({ kind: "undo", id: visit, expectedVersion: cancelled });

    next();
    request = await takeRequest(robin, "Maria Delgado");
    next();
    await addNote(robin, {
      requestId: request,
      note: "Fictional words nobody may find in the log",
    });
    next();
    await decideRequest(robin, request, NOT_ACTIONABLE);
    await patientCommand({
      kind: "link_request",
      patientId: nunez,
      expectedVersion: corrected,
      requestId: request,
    });

    next();
    const day = await readDayHours(alex, "2027-01-07", asStaff);
    assert.ok(day.ok, JSON.stringify(day));
    const hours = await executeDayHoursCommand(alex, {
      idempotencyKey: "00000000-0000-4000-8000-000000000001",
      command: {
        providerId: morgan,
        date: "2027-01-07",
        scope: "date",
        windows: [],
        expectedVersion: String(day.providers.find(({ id }) => id === morgan)?.version),
        dryRun: false,
      },
    });
    assert.ok(hours.ok && !hours.dryRun, JSON.stringify(hours));
    next();
    const undone = await undoDayHoursChange(alex, {
      idempotencyKey: "00000000-0000-4000-8000-000000000002",
      changeId: String(hours.changeId),
      expectedVersion: hours.version,
    });
    assert.ok(undone.ok, JSON.stringify(undone));

    next();
    await setOfficeHours(
      practice,
      [1, 2, 3, 4, 5].map((weekday) => ({ weekday, openMinute: 540, closeMinute: 660 })),
      { keepBooked: true },
    );

    next();
    const added = await addRecipient(alex, { email: "front.office@mock.com" });
    assert.ok(added.ok, JSON.stringify(added));
    next();
    await setStaffTour(alex, { tour: "admin", status: "finished" });
    next();
    // Two sign-ins in the same instant, which only their ids can put in order.
    await recordSignIn(robin.id);
    await recordSignIn(alex.id);
    await recordAccess(robin.id, {
      action: AUDIT_ACTIONS.REQUESTS_PRINT_NEW,
      count: 1,
      activity: { row_count: 1, request_ids: [request] },
    });
    next();
  });

  void it("says what everybody did, newest first, in plain words", async () => {
    const read = await page(alex);
    // The two sign-ins and the packet share an instant, so only their ids say which comes first.
    assert.deepEqual(new Set(said(read).slice(0, 3)), new Set(LATEST));
    assert.deepEqual(said(read).slice(3), [
      "Alex Example finished the admin tour",
      "Alex Example added front.office@mock.com to notification emails",
      "Alex Example updated Tampa's details and hours",
      "Alex Example moved Morgan Sample's hours to match new office hours",
      "Alex Example moved Riley Sample's hours to match new office hours",
      "Alex Example undid a change to Morgan Sample's hours",
      "Alex Example changed Morgan Sample's hours for Thu, Jan 7",
      "Alex Example linked a request to Zoë García-Núñez",
      "Robin Example closed a request",
      "Robin Example added a note to a request",
      "Robin Example added an appointment request",
      "Alex Example undid cancelling Zoë García-Núñez's Wed, Jan 6 at 10:00 AM appointment",
      "Alex Example cancelled Zoë García-Núñez's Wed, Jan 6 at 10:00 AM appointment with Riley Sample",
      "Alex Example moved Zoë García-Núñez to Wed, Jan 6 at 10:00 AM with Riley Sample",
      "Alex Example booked Zoë García-Núñez for Wed, Jan 6 at 9:00 AM with Morgan Sample",
      "Alex Example updated Zoë García-Núñez's details",
      "Alex Example added Zoë García-Núñez as a patient",
      "Alex Example added Riley Sample to the schedule",
      "Alex Example added Morgan Sample to the schedule",
      "Alex Example added the Office visit appointment type",
    ]);
    assert.equal(read.nextCursor, null);
    assert.deepEqual(read.counts, { hidden: 0 });
    const ids = read.rows.map(({ id }) => id);
    assert.equal(new Set(ids).size, ids.length);
  });

  void it("shows staff the work of the practice, but not its settings or who else signed in", async () => {
    const [own, everything] = [await page(robin), await page(alex)];
    const kept = everything.rows.filter(
      ({ category, actor }) =>
        category !== "settings" && (category !== "sign_ins" || actor === "Robin Example"),
    );
    assert.deepEqual(own.rows, kept);
    // What they may not see is not counted as hidden by their filters either.
    assert.deepEqual(own.counts, { hidden: 0 });
    assert.deepEqual((await page(robin, { categories: ["settings"] })).rows, []);
    assert.deepEqual((await page(robin, { query: "front.office" })).rows, []);
  });

  void it("shows what an appointment was moved from, and what an Undo took back", async () => {
    const { rows } = await page(alex, { categories: ["appointments"] });
    const [undone, , moved, booked] = rows;
    assert.deepEqual(
      [undone.icon, undone.via, undone.recordHref, undone.scheduleHref],
      [
        "cancelled",
        "undo",
        `/admin/schedule?patient=${nunez}`,
        "/admin/schedule?view=day&date=2027-01-06",
      ],
    );
    assert.deepEqual(moved.change, {
      before: "Wed, Jan 6 at 9:00 AM with Morgan Sample",
      after: "Wed, Jan 6 at 10:00 AM with Riley Sample",
    });
    assert.deepEqual(booked.change, {
      before: "No appointment",
      after: "Wed, Jan 6 at 9:00 AM with Morgan Sample",
    });
  });

  void it("shows what a patient's record said before and after a correction", async () => {
    const { rows } = await page(alex, { categories: ["requests"], query: "update" });
    assert.deepEqual(
      rows.map((row) => row.change),
      [{ before: "Phone 813-555-0101", after: "Phone 813-555-0199" }],
    );
  });

  void it("filters to exactly the matching rows of the whole log, newest first", async () => {
    const whole = await page(alex);
    const day = "2027-01-04";
    const filters: readonly (readonly [ActivityFilters, (row: ActivityRow) => boolean])[] = [
      ...(["appointments", "requests", "schedule", "sign_ins", "settings"] as const).map(
        (category) =>
          [{ categories: [category] }, (row: ActivityRow) => row.category === category] as const,
      ),
      ...APPOINTMENT_ACTIONS.map(
        (action) =>
          [
            { appointmentActions: [action] },
            (row: ActivityRow) => row.category !== "appointments" || row.icon === action,
          ] as const,
      ),
      [
        { providerId: morgan },
        ({ sentence, change }) =>
          sentence.includes("Morgan Sample") || (change?.before.includes("Morgan Sample") ?? false),
      ],
      [{ from: day, to: day }, () => true],
      [{ from: "2027-01-05" }, () => false],
      [{ to: "2027-01-03" }, () => false],
      [
        {
          categories: ["appointments"],
          appointmentActions: ["booked"],
          providerId: riley,
          from: day,
        },
        () => false,
      ],
      [
        {
          categories: ["appointments"],
          appointmentActions: ["moved"],
          providerId: morgan,
          from: day,
        },
        ({ icon }) => icon === "moved",
      ],
    ];
    for (const [filter, matches] of filters) {
      const read = await page(alex, filter);
      const name = JSON.stringify(filter);
      const expected = whole.rows.filter((row) => matches(row));
      assert.deepEqual(read.rows, expected, name);
      assert.equal(read.nextCursor, null, name);
    }
    const visits = await page(alex, { categories: ["appointments"] });
    // An office's change is one stored change and three rows: its own and one for each provider.
    assert.deepEqual(visits.counts, { hidden: whole.rows.length - 2 - visits.rows.length });
  });

  void it("finds a change by any word for what was done, by whom, and to what", async () => {
    const whole = await page(alex);
    const about = (matches: (sentence: string) => boolean) =>
      said(whole).filter((sentence) => matches(sentence));
    const patient = about((sentence) => sentence.includes("Zoë García-Núñez"));
    const searches: readonly (readonly [string, readonly string[]])[] = [
      ["Zoë García-Núñez cancel", patient.filter((sentence) => sentence.includes("cancel"))],
      ["zoe garcia nunez cancel", patient.filter((sentence) => sentence.includes("cancel"))],
      ["riley moved", about((sentence) => sentence.includes("moved Zoë"))],
      ["morgan moved", about((sentence) => sentence.includes("moved Zoë"))],
      ["front.office@mock.com", about((sentence) => sentence.includes("front.office"))],
      ["office visit type", about((sentence) => sentence.includes("Office visit"))],
      ["robin note", about((sentence) => sentence.includes("a note"))],
      [
        "maria robin request",
        about(
          (sentence) => /^Robin .* an? .*request$/u.test(sentence) && !/packet/u.test(sentence),
        ),
      ],
      ["alex signed in", about((sentence) => sentence === "Alex Example signed in")],
      ["tour", about((sentence) => sentence.includes("tour"))],
      ["  ", said(whole)],
      ["nobody", []],
      ["fictional", []],
      ["813-555-0199", []],
    ];
    for (const [query, expected] of searches) {
      assert.deepEqual(said(await page(alex, { query })), expected, query);
    }
    const found = await page(alex, { query: "zoe" });
    assert.deepEqual(
      new Set(found.rows.map(({ recordHref }) => recordHref)),
      new Set([`/admin/schedule?patient=${nunez}`]),
    );
    assert.deepEqual(found.counts, { hidden: whole.rows.length - 2 - found.rows.length });
  });

  void it("reads the same rows page by page as in one long page", async () => {
    const whole = await page(alex);
    for (const limit of [1, 2, 7]) {
      const rows: ActivityRow[] = [];
      let cursor: Page["nextCursor"] = null;
      do {
        const read = await page(alex, {}, { cursor, limit });
        assert.equal(read.counts === null, cursor !== null);
        rows.push(...read.rows);
        cursor = read.nextCursor;
      } while (cursor !== null);
      assert.deepEqual(rows, whole.rows);
    }
  });

  void it("looks for a word that starts too many names in the rows themselves", async () => {
    const exact = await page(alex, { query: "zoe" });
    // As if every patient the practice has were called Zoe.
    const common = await practice.medplum.during(
      async (sent, forward) => {
        const form = new URLSearchParams(await sent.clone().text());
        if (!sent.url.includes("/Patient/_search") || !form.has("name:contains")) return forward();
        const entry = Array.from({ length: 301 }, (_, index) => ({
          resource: {
            resourceType: "Patient",
            id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
            meta: { versionId: "1", lastUpdated: NOW.toISOString() },
            name: [{ text: "Zoe Example" }],
          },
        }));
        return Response.json({ resourceType: "Bundle", type: "searchset", entry });
      },
      async () => page(alex, { query: "zoe" }),
    );
    assert.deepEqual(common.rows, exact.rows);
    // How many rows that leaves out nobody knows without reading them all.
    assert.equal(common.counts, null);
  });

  void it("lists every kind of change, or names it as one for the Technical record", () => {
    const listed = new Set(codesFor(true, {}));
    const missing = Object.values(AUDIT_ACTIONS).filter((action) => !listed.has(action));
    assert.deepEqual(new Set(missing), new Set(TECHNICAL_ACTIONS));
    const commands = [
      ...commandKinds(schedulingSettingsCommandInputSchema.shape.command.unwrap()).map(
        (kind) => `scheduling.${kind}`,
      ),
      ...commandKinds(appointmentCommandInputSchema.shape.command).map(
        (kind) => `appointment.${kind}`,
      ),
      ...commandKinds(patientCommandInputSchema.shape.command).map((kind) => `patient.${kind}`),
    ];
    assert.deepEqual(
      commands.filter((code) => !listed.has(code)),
      [],
    );
  });

  void it("keeps every stored change in the Technical record, with its real name", async () => {
    const read = await readTechnicalRecord(alex, 1, asAdmin);
    assert.ok(read.ok);
    assert.deepEqual([read.total, read.totalPages, read.offset], [read.entries.length, 1, 0]);
    const booked = read.entries.find(({ action }) => action === "appointment.book");
    assert.deepEqual(
      [booked?.actor, booked?.entity, booked?.entityId, booked?.outside],
      ["Alex Example", "appointment", visit, null],
    );
    const beyond = await readTechnicalRecord(alex, 9, asAdmin);
    assert.ok(beyond.ok);
    assert.deepEqual([beyond.entries, beyond.total, beyond.offset], [[], read.total, 800]);
  });

  void it("proves who read the log, and says no more than how much they saw", async () => {
    const evidence = async () => auditEvents(practice.medplum, "access");
    const earlier = new Set((await evidence()).map(({ id }) => id));
    const added = async () => (await evidence()).filter(({ id }) => !earlier.has(id));
    await page(robin, { categories: ["sign_ins"] });
    assert.deepEqual(await added(), []);
    await page(robin, { query: "zoe" });
    const kept = await added();
    assert.deepEqual(
      kept.map(({ subtype }) => subtype?.at(0)?.code),
      ["activity.read"],
    );
    assert.doesNotMatch(JSON.stringify(kept), /zo[eë]/iu);
  });

  void it("answers a read it cannot make or was asked wrongly with a reason", async () => {
    const asked = async (over: object) =>
      readActivity(alex, { filters: {}, cursor: null, ...over }, asAdmin);
    const invalid = { ok: false, code: "invalid_command" };
    for (const over of [
      { limit: 101 },
      { limit: 0 },
      { filters: { from: "2027-01-05", to: "2027-01-04" } },
      { filters: { query: "a b c d e f g h i" } },
    ]) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.deepEqual(await asked(over), invalid);
    }
    await practice.medplum.during(
      failing(({ url }) => url.includes("/AuditEvent")),
      async () => {
        const unavailable = { ok: false, code: "unavailable" };
        assert.deepEqual(await asked({}), unavailable);
        assert.deepEqual(await readTechnicalRecord(alex, 1, asAdmin), unavailable);
      },
    );
  });
});
