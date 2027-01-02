import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, it } from "node:test";

import { instantIn, stringIn } from "@/platform/medplum/fhir";
import type { ResourceType } from "@/platform/medplum/fhir";
import { SYSTEM } from "@/platform/medplum/names";

import { agrees, linesOf } from "../../../medplum/importer/compare";
import type { Finding } from "../../../medplum/importer/compare";
import { ImportRefused } from "../../../medplum/importer/engine";
import { findGaps } from "../../../medplum/importer/gaps";
import { readExport, sourceFrom, UnknownSource } from "../../../medplum/importer/source";
import { exportPractice, generatePractice } from "../../../scripts/demo-data/practice.mjs";
import {
  EXPORT_FOLDER,
  exportWith,
  formerly,
  FORMER,
  startCutover,
} from "../../support/former-practice";
import type { Cutover } from "../../support/former-practice";
import { isCommit } from "../../support/medplum";
import { withTempDir } from "../../support/process";

/* The move from the former portal, on an export of its own database (test/support/former-portal):
   what comes over, and what stops it. What staff can do afterwards is in `cutover.test.ts`. */

const trouble = (findings: readonly Finding[]) =>
  findings.filter((finding) => !agrees(finding)).flatMap((finding) => linesOf(finding));

void describe("an export", () => {
  const inCopy = (change: (folder: string) => void) =>
    withTempDir("wgi-export-", (folder) => {
      cpSync(EXPORT_FOLDER, folder, { recursive: true });
      change(folder);
      return readExport(folder);
    });
  const edited = (name: string, edit: (text: string) => string) => (folder: string) => {
    const file = join(folder, name);
    writeFileSync(file, edit(readFileSync(file, "utf8")));
  };

  void it("is known by what it holds", () => {
    assert.equal(inCopy(() => undefined).digest, FORMER.digest);
    const other = inCopy(edited("patients.ndjson", (text) => text.replace("Hector", "Victor")));
    assert.notEqual(other.digest, FORMER.digest);
  });

  void it("is refused when it isn't whole or isn't what the importer was written for", () => {
    const refusals: readonly (readonly [string, (text: string) => string, RegExp])[] = [
      [
        "inventory.json",
        (text) => text.replace('"frozen": true', '"frozen": false'),
        /took writes/u,
      ],
      ["patients.ndjson", (text) => text.slice(text.indexOf("\n") + 1), /patients has 2 rows/u],
      ["inventory.json", (text) => text.replace('"archived_at"', '"nickname"'), /nickname/u],
      ["inventory.json", (text) => text.replace('"patients": {', '"payers": {'), /payers/u],
      ["patients.ndjson", (text) => text.replace('"version": ', '"version": -'), /version/u],
    ];
    for (const [file, edit, message] of refusals) {
      assert.throws(
        () => inCopy(edited(file, edit)),
        (error) => {
          assert.ok(error instanceof UnknownSource, String(error));
          assert.match(error.message, message);
          assert.doesNotMatch(error.message, /Ejemplo|Muestra/u);
          return true;
        },
      );
    }
  });

  void it("is checked for what it contradicts itself about", () => {
    assert.deepEqual(trouble(findGaps(FORMER)), []);
    const without = (rows: readonly Readonly<Record<string, unknown>>[]) => rows.slice(1);
    const [balance] = FORMER.rows("patient_billing_accounts");
    const broken = findGaps(
      exportWith({
        patients: (rows) => rows.map((row) => ({ ...row, date_of_birth: "1950-01-01" })),
        patient_revisions: without,
        appointments: (rows) => rows.map((row) => ({ ...row, reason: "Another reason" })),
        scheduling_changes: (rows) => rows.filter(({ command }) => command !== "reschedule"),
        patient_clinical_records: (rows) =>
          rows.map((row) => ({ ...row, note_text: "Something nobody signed" })),
        patient_clinical_revisions: without,
        patient_billing_accounts: () => [{ ...balance, balance_cents: 1, version: 9 }],
        requests: (rows) =>
          rows.map((row) => (row.status === "closed" ? { ...row, status: "contacted" } : row)),
        request_events: (rows) => rows.filter(({ type }) => type !== "contact_attempt"),
      }),
    );
    assert.deepEqual(
      broken.filter((finding) => agrees(finding)),
      [],
    );
    // What is told names the records, and says nothing of what is in them.
    assert.doesNotMatch(trouble(broken).join("\n"), /1950|Another|nobody signed/u);
  });
});

/** Counts of everything the importer writes, to see that nothing came twice. */
const MOVED = [
  "Appointment",
  "AuditEvent",
  "Basic",
  "ChargeItem",
  "Communication",
  "DocumentReference",
  "HealthcareService",
  "Location",
  "Patient",
  "Person",
  "Practitioner",
  "PractitionerRole",
  "QuestionnaireResponse",
  "Schedule",
  "Slot",
  "Task",
] as const satisfies readonly ResourceType[];

let cutover: Cutover;
beforeEach(async () => {
  cutover = await startCutover();
});

const counts = async () =>
  Object.fromEntries(
    await Promise.all(
      MOVED.map(async (type): Promise<readonly [string, number]> => {
        // The server keeps events of its own beside the portal's.
        const own = type === "AuditEvent" ? { type: `${SYSTEM.audit}|business` } : undefined;
        const found = await cutover.medplum.records.all(type, own);
        return [type, found.length];
      }),
    ),
  );

const isVerified = async () => instantIn(await cutover.revision(), "import-verified-at") !== null;

void describe("an import", () => {
  void it("brings over everything the former portal held, once", async () => {
    assert.deepEqual(trouble(await cutover.move()), []);
    assert.equal(await isVerified(), true);
    const first = await counts();
    assert.equal(first.Patient, 3);
    assert.equal(first.Task, 26);

    assert.deepEqual(trouble(await cutover.move()), []);
    assert.deepEqual(trouble(await cutover.compare()), []);
    assert.deepEqual(await counts(), first);
  });

  void it("goes on where it broke off, and does nothing twice when an answer is lost", async () => {
    await cutover.move();
    const whole = await counts();

    cutover = await startCutover();
    let commits = 0;
    cutover.medplum.interfere(async (request, forward) => {
      if (!isCommit(request)) return forward();
      commits += 1;
      if (commits > 12) throw new TypeError("The line is dead");
      const answer = await forward();
      if (commits % 3 === 0) throw new TypeError("The answer was lost");
      return answer;
    });
    await assert.rejects(cutover.move(), ImportRefused);
    assert.equal(await isVerified(), false);
    cutover.medplum.interfere(null);
    assert.deepEqual(trouble(await cutover.move()), []);
    assert.deepEqual(await counts(), whole);
  });

  void it("never runs beside the portal, over records or in place of another", async () => {
    const other = exportWith({ patients: (rows) => rows.toReversed() });
    assert.notEqual(other.digest, FORMER.digest);
    await cutover.medplum.records.create({ resourceType: "Patient", active: true });
    await assert.rejects(cutover.move(), /empty project, and this one has Patient/u);
    await assert.rejects(cutover.compare(), /nothing to compare/u);

    cutover = await startCutover();
    await cutover.move();
    await assert.rejects(cutover.move(other), /another export/u);
    await cutover.open();
    await assert.rejects(cutover.move(), /Hold writes first/u);
  });

  void it("finds what isn't as the export says, and takes its word back", async () => {
    await cutover.move();
    const { records } = cutover.medplum;
    const [patient] = await records.all("Patient", { "name:contains": "Hector" });
    await records.update({ ...patient, birthDate: "1950-01-01" });
    const [entry] = await records.all("ChargeItem");
    await records.create({ ...entry, id: undefined, meta: undefined, identifier: undefined });
    const events = await records.all("AuditEvent", { type: `${SYSTEM.audit}|business` });
    const told = events.find((event) => stringIn(event, "legacy-id") !== null);
    assert.ok(told);
    await records.damage({ ...told, outcome: "8" });

    const found = trouble(await cutover.compare());
    const hector = formerly("patients", "Hector Muestra").id;
    const ana = formerly("patients", "Ana María Ejemplo").id;
    assert.deepEqual(
      found.filter((line) => !line.startsWith("  missing")),
      [
        "patients: 3 of 3",
        `  differs: ${hector} (chain, dateOfBirth)`,
        // Something in this ledger does not belong there, so it says nothing any more.
        "ledger balances: 1 of 1",
        `  differs: ${ana} (balanceCents, version)`,
        "ledger entries: 0 of 5",
        "what events say: 287 of 287",
        `  differs: ${stringIn(told, "legacy-id")} (outcome)`,
      ],
    );
    assert.equal(await isVerified(), false);

    // A project like that is not opened, and importing again does not make it right.
    assert.notDeepEqual(trouble(await cutover.move()), []);
    assert.equal(await isVerified(), false);
  });

  void it("imports a full multi-batch demo practice and a >200-entry patient billing ledger", async () => {
    const now = Date.parse("2026-06-10T15:00:00Z");
    const full = sourceFrom(
      exportPractice(generatePractice({ seed: "importer-full-proof", now, profile: "full" }), now),
    );
    assert.ok(full.rows("patients").length > 10);
    assert.deepEqual(trouble(await cutover.move(full)), []);

    // Exercise billing.packed's multi-step continuation branch (>200 entries on one account).
    cutover = await startCutover();
    const [account] = FORMER.rows("patient_billing_accounts");
    const [sample] = FORMER.rows("patient_billing_entries");
    const manyEntries = Array.from({ length: 205 }, (_, index) => ({
      ...sample,
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      version: index + 1,
      kind: "charge",
      amount_cents: 100,
      resulting_balance_cents: (index + 1) * 100,
      payment_method: null,
      source_entry_id: null,
      appointment_id: null,
      occurred_at: new Date(Date.parse("2026-04-01T12:00:00Z") + index * 60_000).toISOString(),
    }));
    const bigLedger = exportWith({
      patient_billing_accounts: () => [{ ...account, version: 205, balance_cents: 20_500 }],
      patient_billing_entries: () => manyEntries,
      patient_billing_receipts: () => [],
    });
    assert.deepEqual(trouble(await cutover.move(bigLedger)), []);
  });
});
