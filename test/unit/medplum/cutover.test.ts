import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import { readActivity } from "@/domains/activity/server/activity";
import { executeBillingCommand } from "@/domains/billing/server/commands";
import { readPatientBilling } from "@/domains/billing/server/reads";
import { executeClinicalCommand } from "@/domains/clinical/server/commands";
import { readClinicalRecord } from "@/domains/clinical/server/reads";
import { executePatientCommand } from "@/domains/patients/server/commands";
import { readPatient } from "@/domains/patients/server/reads";
import { executeRequestCommand } from "@/domains/requests/server/commands";
import { readFullRecord } from "@/domains/requests/server/record-reads";
import { disposeRequest } from "@/domains/requests/server/retention";
import { undoDayHoursChange } from "@/domains/scheduling/server/settings/day-hours";
import { executeAppointmentCommand } from "@/domains/scheduling/server/visits/command";

import { formerly, FORMER, startCutover } from "../../support/former-practice";
import type { Cutover } from "../../support/former-practice";

/* The first minutes after the move from the former portal: staff find what they knew, take back
   what they had just done there, and cannot do a former command a second time. */

const ADMIN = "front.desk@mock.com";
const NURSE = "finley.sample6@mock.com";
const DOCTOR = "avery.sample1@mock.com";

let cutover: Cutover;
beforeEach(async () => {
  cutover = await startCutover();
  await cutover.move();
  await cutover.open();
});

const provider = (name: string) => {
  const row = FORMER.rows("scheduling_providers").find((one) => one.name === name);
  assert.ok(row);
  return row;
};

/** The last thing anybody did to a record in the former portal. */
const lastChangeTo = (id: string) => {
  const [last] = FORMER.rows("scheduling_changes")
    .filter((row) => row.entity_id === id)
    .toSorted((a, b) => b.version - a.version);
  return last;
};

/** A key somebody has used in the former portal. */
function usedKey(
  receipts: readonly { readonly actor_id: string; readonly idempotency_key: string }[],
  email: string,
): string {
  const account = FORMER.rows("staff_profiles").find((row) => row.email === email)?.user_id;
  const receipt = receipts.find((row) => row.actor_id === account);
  assert.ok(receipt);
  return receipt.idempotency_key;
}

const ANA = formerly("patients", "Ana María Ejemplo");
const HECTOR = formerly("requests", "Hector Muestra");

void describe("the portal after the move", () => {
  void it("shows a request with everything that happened to it", async () => {
    const admin = await cutover.backAtWork(ADMIN);
    const reader = await cutover.medplum.readerAs("portal-administrator");
    const requestId = await cutover.idOf("Task", HECTOR.id);
    const request = await readFullRecord(admin, requestId, reader);
    assert.ok(request);
    const { state, closureReason, version, callAgainAt } = request;
    assert.deepEqual(
      { state, closureReason, version, callAgainAt },
      { state: "closed", closureReason: "wont_schedule", version: "5", callAgainAt: null },
    );
    assert.deepEqual(
      request.history.map((entry) => [
        entry.kind,
        "command" in entry ? entry.command : null,
        "actor" in entry ? entry.actor : null,
      ]),
      [
        // The author of the first call has no account any more, and keeps the credit.
        ["note", null, "dana.former@mock.com"],
        ["undo", null, ADMIN],
        ["transition", "reopen_request", ADMIN],
        ["transition", "close_request", ADMIN],
        ["transition", "record_contact_attempt", "dana.former@mock.com"],
        ["contact_attempt", null, "dana.former@mock.com"],
        ["delivery", null, null],
        ["created", null, null],
      ],
    );
    const call = request.history.find((entry) => entry.kind === "contact_attempt");
    assert.ok(call);
    assert.equal(call.outcome, "voicemail");
    assert.equal(call.callAgainAt, "2026-12-31T04:25:07.177Z");
  });

  void it("shows a patient's record, ledger and signed note", async () => {
    const admin = await cutover.backAtWork(ADMIN);
    const reader = await cutover.medplum.readerAs("portal-administrator");
    const patientId = await cutover.idOf("Patient", ANA.id);
    const patient = await readPatient(admin, { patientId }, reader);
    assert.ok(patient.ok);
    assert.equal(patient.patient.name, ANA.name);
    assert.equal(patient.patient.version, String(ANA.version));

    const billing = await readPatientBilling(admin, { patientId }, reader);
    assert.ok(billing.ok);
    assert.equal(billing.balanceCents, -3500);
    assert.deepEqual(
      billing.entries.items.map(({ kind, resultingBalanceCents }) => [kind, resultingBalanceCents]),
      [
        ["reversal", -3500],
        ["adjustment", 9000],
        ["refund", 9500],
        ["payment", 7500],
        ["charge", 12500],
      ],
    );

    const signed = FORMER.rows("patient_clinical_records").find((row) => row.status === "signed");
    assert.ok(signed);
    const recordId = await cutover.idOf("DocumentReference", signed.id);
    const clinical = await readClinicalRecord(admin, { recordId }, reader);
    assert.ok(clinical.ok);
    assert.equal(clinical.record.noteText, signed.note_text);
    assert.deepEqual(
      [clinical.record.signature?.email, clinical.record.signature?.at],
      [DOCTOR, signed.signed_at],
    );
    assert.deepEqual(
      clinical.history.items.map(({ command }) => command),
      ["sign", "update_draft", "create"],
    );
  });

  void it("goes on with the log where the former portal stopped", async () => {
    const admin = await cutover.backAtWork(ADMIN);
    const reader = await cutover.medplum.readerAs("portal-administrator");
    const filters = { categories: ["appointments" as const] };
    const log = await readActivity(admin, { filters, cursor: null }, reader);
    assert.ok(log.ok);
    const nurseName = FORMER.rows("staff_profiles").find(
      (row) => row.email === NURSE,
    )?.display_name;
    assert.deepEqual(
      log.rows.map(({ icon, via, actor, bold }) => [icon, via, actor, bold[0]]),
      [
        ["booked", null, nurseName, ANA.name],
        ["cancelled", null, nurseName, "Hector Muestra"],
        ["booked", null, nurseName, "Hector Muestra"],
        ["cancelled", "undo", nurseName, "Hector Muestra"],
        ["cancelled", null, nurseName, "Hector Muestra"],
        ["booked", null, nurseName, "Hector Muestra"],
        ["moved", null, nurseName, ANA.name],
        ["booked", null, nurseName, ANA.name],
      ],
    );
  });

  void it("takes back a visit moved in the former portal, and its request with it", async () => {
    const nurse = await cutover.backAtWork(NURSE);
    const moved = FORMER.rows("appointments").find(
      ({ id }) => lastChangeTo(id).command === "reschedule",
    );
    assert.ok(moved);
    const change = lastChangeTo(moved.id);
    const id = await cutover.idOf("Appointment", moved.id);
    const undo = async () =>
      executeAppointmentCommand(nurse, {
        idempotencyKey: randomUUID(),
        command: {
          kind: "undo",
          id,
          expectedVersion: String(moved.version),
          requestVersion: String(change.request_after_version),
        },
      });
    assert.deepEqual(await undo(), {
      ok: true,
      entity: "appointment",
      id,
      version: "3",
      request: {
        id: await cutover.idOf("Task", moved.source_request_id ?? ""),
        state: "booked",
        version: "4",
        callAgainAt: null,
        appointmentAt: "2027-01-11T13:00:00.000Z",
      },
    });
    // Only once.
    assert.equal((await undo()).ok, false);
  });

  void it("doesn't give a cancelled visit back a time that somebody else has now", async () => {
    const nurse = await cutover.backAtWork(NURSE);
    const cancelled = FORMER.rows("appointments").find((row) => row.status === "cancelled");
    assert.ok(cancelled);
    const undone = await executeAppointmentCommand(nurse, {
      idempotencyKey: randomUUID(),
      command: {
        kind: "undo",
        id: await cutover.idOf("Appointment", cancelled.id),
        expectedVersion: String(cancelled.version),
      },
    });
    assert.deepEqual(undone, { ok: false, code: "provider_conflict" });
  });

  void it("takes back a day's hours, unless the provider was changed since", async () => {
    const admin = await cutover.backAtWork(ADMIN);
    const takeBack = async ({ id, version }: ReturnType<typeof provider>) => {
      const change = FORMER.rows("scheduling_changes").find(
        (row) => row.entity_id === id && row.command === "set_provider_day_hours",
      );
      assert.ok(change);
      return undoDayHoursChange(admin, {
        idempotencyKey: randomUUID(),
        changeId: change.id,
        expectedVersion: String(version),
      });
    };
    const doctor = provider("Dr. Avery Sample1");
    const id = await cutover.idOf("Practitioner", doctor.id);
    assert.deepEqual(await takeBack(doctor), { ok: true, entity: "provider", id, version: "4" });
    assert.deepEqual(await takeBack(provider("Morgan Sample")), {
      ok: false,
      code: "stale_version",
      currentVersion: "3",
    });
  });

  void it("never carries out a former command a second time", async () => {
    const admin = await cutover.backAtWork(ADMIN);
    const doctor = await cutover.backAtWork(DOCTOR);
    const patientId = await cutover.idOf("Patient", ANA.id);
    const decision = FORMER.rows("request_transitions").find((row) => row.actor_email === ADMIN);
    assert.ok(decision);
    const answers = await Promise.all([
      undoDayHoursChange(admin, {
        idempotencyKey: usedKey(FORMER.rows("scheduling_command_receipts"), ADMIN),
        changeId: randomUUID(),
        expectedVersion: "3",
      }),
      executePatientCommand(admin, {
        idempotencyKey: usedKey(FORMER.rows("patient_command_receipts"), ADMIN),
        command: { kind: "set_archived", patientId, expectedVersion: "2", archived: true },
      }),
      executeClinicalCommand(doctor, {
        idempotencyKey: usedKey(FORMER.rows("clinical_command_receipts"), DOCTOR),
        command: {
          kind: "create",
          patientId,
          content: { kind: "note", title: "Office visit", noteText: "Fictional" },
        },
      }),
      executeBillingCommand(admin, {
        idempotencyKey: usedKey(FORMER.rows("patient_billing_receipts"), ADMIN),
        command: {
          kind: "adjustment",
          patientId,
          expectedVersion: "5",
          description: "Courtesy",
          amountCents: -500,
        },
      }),
      executeRequestCommand(admin, {
        requestId: await cutover.idOf("Task", decision.request_id),
        expectedVersion: String(decision.resulting_version),
        idempotencyKey: decision.idempotency_key,
        command: { kind: "close_request", reason: "not_actionable" },
      }),
    ]);
    const refused = { ok: false, code: "idempotency_conflict" };
    assert.deepEqual(
      answers,
      answers.map(() => refused),
    );
  });

  void it("keeps a legal hold", async () => {
    const admin = await cutover.backAtWork(ADMIN);
    const input = {
      requestId: await cutover.idOf("Task", HECTOR.id),
      authorization: "REF-2026-8",
    };
    assert.deepEqual(await disposeRequest(admin.id, input), { ok: false, code: "held" });
  });
});
