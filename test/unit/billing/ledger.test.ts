import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import type { BillingCommandInput } from "@/domains/billing/contract";
import { executeBillingCommand } from "@/domains/billing/server/commands";
import { readPatientBilling } from "@/domains/billing/server/reads";
import { connectAs } from "@/platform/medplum/clients";
import { FhirReader } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";

import type { TestStaff } from "../../support/medplum";
import {
  addPatient,
  addPlace,
  bookVisit,
  patientCommand,
  startPractice,
} from "../../support/practice";
import type { TestPractice } from "../../support/practice";

type Command = BillingCommandInput["command"];

void describe("a patient's account", () => {
  let practice: TestPractice;
  let staff: TestStaff;
  let patientId: string;
  beforeEach(async () => {
    practice = await startPractice();
    staff = await practice.medplum.staff("staff", "Avery Example");
    patientId = await addPatient(practice);
  });

  const charge = (expectedVersion: string, amountCents = 12_500) =>
    ({
      kind: "charge",
      patientId,
      expectedVersion,
      description: "Office visit",
      amountCents,
      serviceDate: "2026-12-01",
    }) as const;
  const payment = (expectedVersion: string, amountCents = 4000) =>
    ({
      kind: "payment",
      patientId,
      expectedVersion,
      description: "Copay",
      amountCents,
      method: "card",
      externalReference: "REF-1",
    }) as const;
  const refund = (expectedVersion: string, paymentId: string, amountCents: number) =>
    ({
      kind: "refund",
      patientId,
      expectedVersion,
      description: "Overpaid",
      amountCents,
      paymentId,
    }) as const;
  const reverse = (expectedVersion: string, entryId: string) =>
    ({ kind: "reverse", patientId, expectedVersion, description: "By mistake", entryId }) as const;

  const send = async (command: Command, { actor = practice.admin, key = randomUUID() } = {}) =>
    executeBillingCommand(actor, { idempotencyKey: key, command });
  const code = async (command: Command, actor = practice.admin) => {
    const result = await send(command, { actor });
    return result.ok ? result.version : result.code;
  };
  const entered = async (command: Command) => {
    const result = await send(command);
    assert.ok(result.ok);
    return result.entryId;
  };
  const read = async (beforeVersion: string | null = null) => {
    const answer = await readPatientBilling(staff, { patientId, beforeVersion }, practice.reader);
    assert.ok(answer.ok);
    return answer;
  };
  const balance = async () => (await read()).balanceCents;

  void it("starts at nothing, without an account being made", async () => {
    const { balanceCents, version, entries } = await read();
    assert.deepEqual([balanceCents, version, entries.total], [0, "0", 0]);
    assert.equal((await practice.medplum.records.all("Account")).length, 0);
    const nobody = await readPatientBilling(staff, { patientId: randomUUID() }, practice.reader);
    assert.equal("code" in nobody && nobody.code, "patient_not_found");
  });

  void it("adds a charge and a payment, and says who entered them", async () => {
    assert.equal(await code(charge("0"), staff), "1");
    assert.equal(await code(charge("0"), staff), "stale_version");
    assert.equal(await code(payment("1"), staff), "2");
    const { balanceCents, version, entries } = await read();
    assert.deepEqual([balanceCents, version, entries.total], [8500, "2", 2]);
    assert.deepEqual(
      entries.items.map((entry) => [
        entry.kind,
        entry.amountCents,
        entry.resultingBalanceCents,
        entry.serviceDate,
        entry.method,
        entry.externalReference,
        entry.actor.email,
      ]),
      [
        ["payment", -4000, 8500, null, "card", "REF-1", staff.email],
        ["charge", 12_500, 12_500, "2026-12-01", null, null, staff.email],
      ],
    );
  });

  void it("leaves what takes money off an account to an administrator", async () => {
    const paid = await entered(payment("0"));
    const adjustment = {
      kind: "adjustment",
      patientId,
      expectedVersion: "1",
      description: "Courtesy",
      amountCents: -500,
    } as const;
    for (const command of [adjustment, refund("1", paid, 100), reverse("1", paid)]) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- A refusal at a time.
      assert.equal(await code(command, staff), "forbidden");
    }
    assert.equal(await code(adjustment), "2");
    assert.equal(await balance(), -4500);
  });

  void it("refunds no more than was paid and is still there", async () => {
    const paid = await entered(payment("0", 4000));
    const charged = await entered(charge("1"));
    assert.equal(await code(refund("2", charged, 100)), "invalid_command");
    assert.equal(await code(refund("2", randomUUID(), 100)), "entry_not_found");
    const first = await entered(refund("2", paid, 3000));
    assert.equal(await code(refund("3", paid, 1001)), "refund_exceeds_payment");
    assert.equal(await code(reverse("3", paid)), "payment_has_refunds");
    // The refund is taken back, so the whole payment can be refunded or reversed again.
    assert.equal(await code(reverse("3", first)), "4");
    assert.equal(await code(refund("4", paid, 4000)), "5");
    const { entries, balanceCents } = await read();
    assert.equal(balanceCents, 12_500);
    const [latest, reversal] = entries.items;
    assert.deepEqual([latest.kind, latest.method, latest.sourceEntryId], ["refund", "card", paid]);
    assert.deepEqual([reversal.kind, reversal.sourceEntryId], ["reversal", first]);
    assert.equal(entries.items.find(({ id }) => id === first)?.reversedBy, reversal.id);
  });

  void it("takes back an entry once, and never a reversal", async () => {
    const charged = await entered(charge("0"));
    const undone = await entered(reverse("1", charged));
    assert.equal(await balance(), 0);
    assert.equal(await code(reverse("2", charged)), "entry_reversed");
    assert.equal(await code(reverse("2", undone)), "invalid_command");
  });

  void it("keeps an entry with its own patient's visit and account", async () => {
    const place = await addPlace(practice);
    const appointmentId = await bookVisit(practice, { ...place, patientId, time: "09:00" });
    const other = await addPatient(practice, "Sam Example");
    const wrong = "appointment_patient_mismatch";
    assert.equal(await code({ ...charge("0"), patientId: other, appointmentId }), wrong);
    assert.equal(await code({ ...charge("0"), appointmentId: randomUUID() }), wrong);
    assert.equal(await code({ ...charge("0"), patientId: randomUUID() }), "patient_not_found");
    const charged = await entered({ ...charge("0"), appointmentId });
    assert.equal(await code({ ...reverse("0", charged), patientId: other }), "entry_not_found");
    await entered(reverse("1", charged));
    // A reversal belongs to the same visit as what it takes back.
    assert.equal((await read()).entries.items[0].appointmentId, appointmentId);
  });

  void it("still settles the account of an archived patient", async () => {
    await entered(charge("0"));
    const archived = await patientCommand(practice, {
      kind: "set_archived",
      patientId,
      expectedVersion: "1",
      archived: true,
    });
    assert.ok(archived.ok);
    assert.equal(await code(payment("1", 12_500)), "2");
    assert.equal(await balance(), 0);
  });

  void it("counts every cent up to the largest sum a number can hold", async () => {
    const most = Number.MAX_SAFE_INTEGER;
    assert.equal(await code(charge("0", most)), "1");
    assert.equal(await balance(), most);
    assert.equal(await code(charge("1", 1)), "amount_out_of_range");
    assert.equal(await code(payment("1", most)), "2");
    assert.equal(await balance(), 0);
  });

  void it("enters one payment however often it is sent, and one of two at once", async () => {
    const key = randomUUID();
    const [one, two] = await Promise.all([
      send(payment("0"), { key }),
      send(payment("0"), { key }),
    ]);
    assert.ok(one.ok);
    assert.deepEqual(two, one);
    assert.equal(await balance(), -4000);
    const changed = await send(payment("0", 4001), { key });
    assert.equal("code" in changed && changed.code, "idempotency_conflict");

    const codes = await Promise.all([code(charge("1")), code(charge("1"))]);
    assert.deepEqual(new Set(codes), new Set(["2", "stale_version"]));
    assert.equal(await balance(), 8500);
  });

  void it("shows no balance when the entries do not add up to it", async () => {
    await entered(charge("0"));
    const [entry] = await practice.medplum.records.all("ChargeItem");
    await practice.medplum.records.create({ ...entry, id: undefined, meta: undefined });
    const answer = await readPatientBilling(staff, { patientId }, practice.reader);
    assert.equal("code" in answer && answer.code, "unavailable");
    assert.equal(await code(charge("1")), "unavailable");
  });

  void it("has no way to change an entry", async () => {
    await entered(charge("0"));
    const connection = await connectAs("billing");
    const { matches } = await new FhirReader(connection).all("ChargeItem", {});
    const tx = new Transaction();
    tx.update(matches[0], { ...matches[0], status: "aborted" });
    await assert.rejects(tx.commit(connection), { name: "MedplumFailure", kind: "refused" });
  });

  void it("pages through the entries, newest first", async () => {
    for (let version = 0; version < 102; version += 1) {
      // Each entry follows the one before it.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await entered(charge(String(version), 1));
    }
    const newest = await read();
    const { total, items, nextVersion } = newest.entries;
    assert.deepEqual([newest.balanceCents, total, items.length, nextVersion], [102, 102, 100, "3"]);
    const oldest = (await read(nextVersion)).entries;
    assert.deepEqual(
      [oldest.items.map(({ version }) => version), oldest.nextVersion],
      [["2", "1"], null],
    );
    const pastEnd = (await read("1")).entries;
    assert.deepEqual([pastEnd.items, pastEnd.total, pastEnd.nextVersion], [[], 102, null]);
    const badCursor = await readPatientBilling(
      staff,
      { patientId, beforeVersion: "999" },
      practice.reader,
    );
    assert.equal("code" in badCursor && badCursor.code, "invalid_command");
    const emptyPatient = await addPatient(practice, "Empty Ledger");
    const emptyCursor = await readPatientBilling(
      staff,
      { patientId: emptyPatient, beforeVersion: "1" },
      practice.reader,
    );
    assert.equal("code" in emptyCursor && emptyCursor.code, "invalid_command");
  });
});
