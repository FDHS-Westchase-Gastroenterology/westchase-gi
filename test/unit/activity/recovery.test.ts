import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import type { CaseKind, RecoveryEntry } from "@/domains/activity/contract/recovery";
import {
  countRecovery,
  readRecovery,
  reviewCase,
} from "@/domains/activity/server/recovery/recovery";
import { reconcile } from "@/domains/activity/server/recovery/sweep";
import { bookCard } from "@/domains/booking/server/book";
import { executePatientCommand } from "@/domains/patients/server/commands";
import { deactivateAccount } from "@/domains/staff/server/management";
import type { Appointment, Basic, Resource, Stored } from "@/platform/medplum/fhir";
import { identifierIn, isRecord, otherExtensions } from "@/platform/medplum/fhir";
import { extensionUrl, IDENTIFIER, RECORD } from "@/platform/medplum/names";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { operationLedger } from "@/platform/store/operations";

import {
  addPatient,
  addProvider,
  addType,
  bookVisit,
  setClock,
  startPractice,
  visitCommand,
} from "../../support/practice";
import type { TestPractice } from "../../support/practice";
import { takeRequest } from "../../support/requests";

/* What the reconciliation job finds and says, when somebody or something wrote to the server
   beside the portal, or stopped in the middle of a change. */

const MINUTE = 60_000;
const NOW = Date.parse("2027-01-04T15:00:00Z");

void describe("the reconciliation job", () => {
  let practice: TestPractice;
  let asAdmin: FhirReader;
  let wanted: {
    patientId: string;
    providerId: string;
    locationId: string;
    appointmentTypeId: string;
  };

  beforeEach(async () => {
    practice = await startPractice();
    asAdmin = await practice.medplum.readerAs("portal-administrator");
    wanted = {
      locationId: practice.tampaId,
      appointmentTypeId: await addType(practice),
      providerId: await addProvider(practice, practice.tampaId),
      patientId: await addPatient(practice),
    };
  });

  const actor = (): Actor => practice.admin;
  const entries = async (): Promise<readonly RecoveryEntry[]> => {
    const list = await readRecovery(actor(), new Date(), asAdmin);
    assert.ok(list.ok);
    return list.entries;
  };
  const openKinds = async () =>
    (await entries())
      .filter(({ closed }) => closed === null)
      .map(({ kind }) => kind)
      .toSorted((a, b) => a.localeCompare(b));
  const later = (minutes: number) => {
    setClock(new Date(NOW + minutes * MINUTE).toISOString());
  };
  const visitOf = async (id: string) => {
    const found = await practice.medplum.records.all("Appointment", { _id: id });
    return found[0];
  };
  const save = async <T extends Resource>(record: Stored<T>) =>
    practice.medplum.records.update(record);
  const receipts = async (): Promise<readonly Stored<Basic>[]> =>
    (await practice.medplum.records.all("Basic")).filter((one) => isRecord(one, RECORD.receipt));

  void it("finds nothing after an ordinary morning, and writes nothing about it", async () => {
    const id = await bookVisit(practice, { ...wanted, time: "09:00" });
    await bookVisit(practice, { ...wanted, time: "09:30" });
    const { patientId: _patient, appointmentTypeId: _type, ...place } = wanted;
    const moved = await visitCommand(practice, {
      kind: "reschedule",
      id,
      expectedVersion: "1",
      appointmentTypeId: null,
      expectedTypeVersion: null,
      reason: null,
      requestVersion: null,
      ...place,
      start: { date: "2027-01-06", time: "10:30" },
    });
    assert.ok(moved.ok, JSON.stringify(moved));
    const before = (await receipts()).length;
    assert.deepEqual(await reconcile(), { opened: [], closed: 0, settled: [], isPartial: false });
    assert.equal((await receipts()).length, before);
    assert.deepEqual(await entries(), []);
    assert.equal(await countRecovery(asAdmin, new Date()), 0);
  });

  void it("settles a cut-off change that was saved, and reports one that was not", async () => {
    const ledger = operationLedger();
    const [saved] = await receipts();
    const known = identifierIn(saved.identifier, IDENTIFIER.receipt) ?? "";
    const member = practice.admin.id;
    await ledger.begin({ handle: known, family: "patient", member });
    await ledger.begin({ handle: "never-arrived", family: "scheduling", member });
    await ledger.leaveUnresolved("never-arrived");
    // The first of them may still be on its way.
    const first = await reconcile();
    assert.deepEqual([first.opened.length, first.settled], [1, ["never-arrived"]]);
    later(3);
    const second = await reconcile();
    assert.deepEqual([second.opened.length, second.settled], [0, [known]]);
    assert.deepEqual(await ledger.list(), []);

    const [entry] = await entries();
    assert.deepEqual(
      [entry.kind, entry.family, entry.who, entry.closes, entry.links],
      ["command_unsaved", "scheduling", "Alex Example", "by_review", []],
    );
    assert.deepEqual(first.opened, [entry.reference]);
  });

  void it("makes sure that a change still on its way when it is reported can only fail", async () => {
    let release: () => void = () => undefined;
    const reported = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reachedServer: () => void = () => undefined;
    const sent = new Promise<void>((resolve) => {
      reachedServer = resolve;
    });
    let isHeld = false;
    practice.medplum.interfere(async (request, forward) => {
      const isCommit = request.method === "POST" && new URL(request.url).pathname === "/fhir/R4";
      if (!isCommit || isHeld) return forward();
      isHeld = true;
      reachedServer();
      await reported;
      return forward();
    });
    const patient = { name: "Lee Late" };
    const command = { kind: "create", patient } as const;
    const idempotencyKey = randomUUID();
    const late = executePatientCommand(practice.admin, { idempotencyKey, command });
    await sent;
    later(3);
    assert.equal((await reconcile()).opened.length, 1);
    release();
    assert.equal((await late).ok, false);
    practice.medplum.interfere(null);
    assert.equal((await practice.medplum.records.all("Patient")).length, 1);
    assert.deepEqual(await openKinds(), ["command_unsaved"]);

    // Sent again with the same key it is saved, and there is nothing left to look into.
    const again = await executePatientCommand(practice.admin, { idempotencyKey, command });
    assert.ok(again.ok);
    assert.equal((await reconcile()).closed, 1);
    assert.deepEqual(await openKinds(), []);
  });

  void it("reports two visits at one time until one of them is gone", async () => {
    const id = await bookVisit(practice, { ...wanted, time: "09:00" });
    const { id: _id, meta: _meta, ...copy } = await visitOf(id);
    const twin = await practice.medplum.records.create<Appointment>(copy);
    assert.equal((await reconcile()).opened.length, 1);
    assert.equal((await reconcile()).opened.length, 0);
    const [entry] = await entries();
    assert.deepEqual([entry.kind, entry.closes], ["visits_overlap", "by_itself"]);
    assert.deepEqual(entry.links, [{ to: "day", id: "2027-01-06" }]);

    await save({ ...(await visitOf(twin.id)), status: "cancelled" });
    assert.equal((await reconcile()).closed, 1);
    const [closed] = await entries();
    assert.equal(closed.closed?.by, null);
    assert.equal(await countRecovery(asAdmin, new Date()), 0);
  });

  void it("opens a case again under a new code when the same thing happens twice", async () => {
    await bookVisit(practice, { ...wanted, time: "09:00" });
    const [slot] = await practice.medplum.records.all("Slot");
    const freed = await save({ ...slot, status: "free" });
    const first = await reconcile();
    assert.deepEqual(await openKinds(), ["visit_time_unheld"]);
    const held = await save({ ...freed, status: slot.status });
    assert.equal((await reconcile()).closed, 1);
    await save({ ...held, status: "free" });
    const again = await reconcile();
    assert.equal(again.opened.length, 1);
    assert.notDeepEqual(again.opened, first.opened);
    assert.equal((await entries()).length, 1);
  });

  void it("reports time on the calendar that belongs to no visit", async () => {
    await bookVisit(practice, { ...wanted, time: "09:00" });
    const [slot] = await practice.medplum.records.all("Slot");
    const { id: _id, meta: _meta, ...copy } = slot;
    const start = "2027-01-06T16:00:00.000Z";
    await practice.medplum.records.create({ ...copy, start, end: "2027-01-06T16:30:00.000Z" });
    await reconcile();
    assert.deepEqual(await openKinds(), ["visit_time_unheld"]);
  });

  void it("reports a request that says something else than its visit", async () => {
    const requestId = await takeRequest(practice.admin);
    const { types } = await practice.read();
    const booked = await bookCard(
      practice.admin,
      {
        idempotencyKey: randomUUID(),
        command: {
          ...wanted,
          patientId: null,
          expectedTypeVersion: String(types[0].version),
          start: { date: "2027-01-06", time: "09:00" },
          sourceRequestId: requestId,
          requestVersion: "1",
        },
      },
      practice.reader,
    );
    assert.deepEqual(booked, { ok: true });
    await reconcile();
    assert.deepEqual(await openKinds(), []);
    const [task] = await practice.medplum.records.all("Task");
    const extension = [
      ...otherExtensions(task, ["appointment-at"]),
      { url: extensionUrl("appointment-at"), valueInstant: "2027-01-07T14:00:00.000Z" },
    ];
    const wrong = await save({ ...task, extension: [...extension] });
    await reconcile();
    const [entry] = await entries();
    assert.equal(entry.kind, "request_link_broken");
    assert.deepEqual(entry.links, [
      { to: "day", id: "2027-01-06" },
      { to: "request", id: requestId },
    ]);
    await save({ ...wrong, extension: task.extension });
    await reconcile();
    assert.deepEqual(await openKinds(), []);
  });

  void it("reports records that do not read, and changes without their proof", async () => {
    const id = await bookVisit(practice, { ...wanted, time: "09:00" });
    const visit = await visitOf(id);
    await save({ ...visit, extension: [...otherExtensions(visit, ["buffer-before"])] });
    await practice.medplum.records.create({
      resourceType: "Patient",
      name: [{ text: "Sam Beside" }],
    });
    const [receipt] = await receipts();
    const { id: _id, meta: _meta, ...copy } = receipt;
    await practice.medplum.records.create<Basic>(copy);
    await reconcile();
    const expected: readonly CaseKind[] = [
      "duplicate_receipt",
      // The patient from nowhere, and the second receipt, which nobody was named for.
      "missing_evidence",
      "missing_evidence",
      "record_unreadable",
      // Its time is held by a visit nobody can read.
    ];
    assert.deepEqual(
      (await openKinds()).filter((kind) => kind !== "visit_time_unheld"),
      expected,
    );
  });

  void it("lets administrators close what nothing can put right, and keeps it closed", async () => {
    await practice.medplum.records.create({
      resourceType: "Patient",
      name: [{ text: "Sam Beside" }],
    });
    await bookVisit(practice, { ...wanted, time: "09:00" });
    const [slot] = await practice.medplum.records.all("Slot");
    await save({ ...slot, status: "free" });
    await reconcile();
    const open = await entries();
    const idOf = (kind: CaseKind) => open.find((entry) => entry.kind === kind)?.id ?? "";
    const staff = await practice.medplum.staff("staff", "Robin Example");
    const caseId = idOf("missing_evidence");
    assert.deepEqual(await reviewCase(staff, { caseId }), { ok: false, code: "forbidden" });
    assert.deepEqual(await reviewCase(actor(), { caseId: idOf("visit_time_unheld") }), {
      ok: false,
      code: "not_found",
    });
    assert.deepEqual(await reviewCase(actor(), { caseId: slot.id }), {
      ok: false,
      code: "not_found",
    });
    assert.deepEqual(await reviewCase(actor(), { caseId }), { ok: true });
    assert.deepEqual(await reviewCase(actor(), { caseId }), { ok: true });
    await reconcile();
    assert.deepEqual(await openKinds(), ["visit_time_unheld"]);
    const closed = (await entries()).find(({ id }) => id === caseId);
    assert.equal(closed?.closed?.by, "Alex Example");
    later(31 * 24 * 60);
    asAdmin = await practice.medplum.readerAs("portal-administrator");
    assert.deepEqual(
      (await entries()).map(({ kind }) => kind),
      ["visit_time_unheld"],
    );
  });

  void it("shows an account change that has waited too long, and nobody but administrators", async () => {
    const robin = await practice.medplum.staff("staff", "Robin Example");
    const asked = await deactivateAccount(actor(), { id: robin.id });
    assert.ok(asked.ok, JSON.stringify(asked));
    assert.equal(await countRecovery(asAdmin, new Date()), 0);
    later(11);
    assert.equal(await countRecovery(asAdmin, new Date()), 1);
    const [entry] = await entries();
    assert.deepEqual([entry.kind, entry.who], ["account_change_open", "Robin Example"]);
    await assert.rejects(readRecovery(robin, new Date(), practice.reader));
  });

  void it("names nobody and no record in what leaves the server", async () => {
    await bookVisit(practice, { ...wanted, time: "09:00" });
    const [slot] = await practice.medplum.records.all("Slot");
    await save({ ...slot, status: "free" });
    const swept = JSON.stringify(await reconcile());
    const everything = await Promise.all(
      (["Appointment", "Patient", "Slot", "Task", "Basic"] as const).map(async (type) =>
        practice.medplum.records.all(type),
      ),
    );
    for (const { id } of everything.flat()) assert.ok(!swept.includes(id));
  });
});
