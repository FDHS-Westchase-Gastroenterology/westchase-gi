import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import type { ClinicalCommandInput } from "@/domains/clinical/contract";
import { executeClinicalCommand } from "@/domains/clinical/server/commands";
import {
  listClinicalRecords,
  listClinicalSigners,
  readClinicalRecord,
} from "@/domains/clinical/server/reads";
import { connectAs } from "@/platform/medplum/clients";
import { hasResourceType } from "@/platform/medplum/fhir";
import { FhirReader } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";

import type { TestStaff } from "../../support/medplum";
import { addPatient, addProvider, addType, bookVisit, startPractice } from "../../support/practice";
import type { TestPractice } from "../../support/practice";

type Command = ClinicalCommandInput["command"];

const NOTE = { kind: "note", title: "Visit note", noteText: "Fictional “quoted” é." } as const;
const DOCUMENT = {
  kind: "document_reference",
  title: "Outside report",
  serviceDate: "2026-12-01",
  documentSource: "Fictional imaging",
  documentReference: "FAKE-001",
  documentSha256: "a".repeat(64),
} as const;

void describe("clinical records", () => {
  let practice: TestPractice;
  let author: TestStaff;
  let patientId: string;
  beforeEach(async () => {
    practice = await startPractice();
    author = await practice.medplum.staff("staff", "Avery Example");
    patientId = await addPatient(practice);
  });

  const send = async (command: Command, { actor = author, key = randomUUID() } = {}) =>
    executeClinicalCommand(actor, { idempotencyKey: key, command });
  /** The version a command left, or the reason it was refused. */
  const code = async (command: Command, actor = author) => {
    const result = await send(command, { actor });
    return result.ok ? result.version : result.code;
  };
  const create = async (
    content: Extract<Command, { kind: "create" }>["content"] = NOTE,
    actor = author,
  ) => {
    const made = await send({ kind: "create", patientId, content }, { actor });
    assert.ok(made.ok);
    return made.id;
  };
  const letSign = async (userId: string, enabled = true, expectedVersion = "0") =>
    code({ kind: "set_signer", userId, enabled, expectedVersion }, practice.admin);
  const signed = async () => {
    await letSign(author.id);
    const recordId = await create();
    assert.equal(await code({ kind: "sign", recordId, expectedVersion: "1" }), "2");
    return recordId;
  };
  const read = async (recordId: string, beforeVersion: string | null = null) => {
    const answer = await readClinicalRecord(author, { recordId, beforeVersion }, practice.reader);
    assert.ok(answer.ok);
    return answer;
  };
  const list = async (over = {}) => {
    const answer = await listClinicalRecords(author, { patientId, ...over }, practice.reader);
    assert.ok(answer.ok);
    return answer;
  };

  void it("keeps what a note and a document say through an edit", async () => {
    const note = await create({ ...NOTE, noteText: "" });
    assert.equal((await read(note)).record.noteText, "");
    const edit = { kind: "update_draft", recordId: note, expectedVersion: "1" } as const;
    assert.equal(await code({ ...edit, content: NOTE }), "2");
    assert.equal(await code({ ...edit, content: NOTE }), "stale_version");
    assert.equal(
      await code({ ...edit, expectedVersion: "2", content: DOCUMENT }),
      "invalid_command",
    );
    const { record, history } = await read(note);
    assert.equal(record.noteText, NOTE.noteText);
    assert.equal(record.serviceDate, null);
    assert.deepEqual(
      history.items.map(({ command, version, before, after, actor }) => [
        command,
        version,
        before?.noteText,
        after.noteText,
        actor.email,
      ]),
      [
        ["update_draft", "2", "", NOTE.noteText, author.email],
        ["create", "1", undefined, "", author.email],
      ],
    );

    const kept = await read(await create(DOCUMENT));
    assert.deepEqual(kept.record.document, {
      source: "Fictional imaging",
      reference: "FAKE-001",
      sha256: DOCUMENT.documentSha256,
    });
    assert.equal(kept.record.serviceDate, "2026-12-01");
  });

  void it("belongs to a patient, and to a visit only of theirs", async () => {
    const type = await addType(practice);
    const providerId = await addProvider(practice, practice.tampaId);
    const visit = await bookVisit(practice, {
      patientId,
      providerId,
      locationId: practice.tampaId,
      appointmentTypeId: type,
      time: "09:00",
    });
    const make = { kind: "create", patientId, content: NOTE } as const;
    assert.equal(await code({ ...make, patientId: randomUUID() }), "patient_not_found");
    assert.equal(
      await code({ ...make, appointmentId: randomUUID() }),
      "appointment_patient_mismatch",
    );
    const other = await addPatient(practice, "Sam Example");
    assert.equal(
      await code({ ...make, patientId: other, appointmentId: visit }),
      "appointment_patient_mismatch",
    );
    assert.equal(await code({ ...make, appointmentId: visit }), "1");
    assert.equal((await list()).records[0].appointmentId, visit);
  });

  void it("lets nobody sign before an administrator allows it, not even one", async () => {
    const recordId = await create();
    const sign = { kind: "sign", recordId, expectedVersion: "1" } as const;
    assert.equal(await code(sign), "signing_not_enabled");
    assert.equal(
      await code({ ...sign, recordId: await create(NOTE, practice.admin) }, practice.admin),
      "signing_not_enabled",
    );

    const grant = { kind: "set_signer", userId: author.id, enabled: true } as const;
    assert.equal(await code({ ...grant, expectedVersion: "0" }), "forbidden");
    assert.equal(
      await code({ ...grant, userId: randomUUID(), expectedVersion: "0" }, practice.admin),
      "staff_unavailable",
    );
    assert.equal(await letSign(author.id), "1");
    assert.equal(await letSign(author.id), "stale_version");
    assert.equal(await code(sign), "2");
    const { record, canSign } = await read(recordId);
    assert.equal(canSign, true);
    assert.equal(record.status, "signed");
    assert.equal(record.signature?.email, author.email);

    assert.equal(await letSign(author.id, false, "1"), "2");
    const next = await create();
    assert.equal(await code({ ...sign, recordId: next }), "signing_not_enabled");
  });

  void it("keeps a draft for its author and a signature for a note that says something", async () => {
    await letSign(author.id);
    const colleague = await practice.medplum.staff("staff", "Blair Example");
    await letSign(colleague.id);
    const recordId = await create({ ...NOTE, noteText: " \n " });
    const sign = { kind: "sign", recordId, expectedVersion: "1" } as const;
    const edit = { kind: "update_draft", recordId, expectedVersion: "1", content: NOTE } as const;
    assert.equal(await code(edit, colleague), "not_record_author");
    assert.equal(await code(sign, colleague), "not_record_author");
    assert.equal(await code(sign), "empty_note");
    assert.equal(await code(edit), "2");
    assert.equal(await code({ ...sign, expectedVersion: "2" }), "3");
    assert.equal(await code({ ...edit, expectedVersion: "3" }), "record_not_draft");
    assert.equal(await code({ ...sign, expectedVersion: "3" }), "record_not_draft");
  });

  void it("corrects a signed record through one amendment at a time", async () => {
    const recordId = await signed();
    const colleague = await practice.medplum.staff("staff", "Blair Example");
    await letSign(colleague.id);
    const amend = { kind: "amend", recordId, expectedVersion: "2" } as const;
    const draft = await create();
    assert.equal(
      await code({ ...amend, recordId: draft, expectedVersion: "1", content: NOTE }),
      "record_not_signed",
    );
    assert.equal(await code({ ...amend, content: DOCUMENT }), "invalid_command");
    const made = await send({ ...amend, content: NOTE }, { actor: colleague });
    assert.ok(made.ok);
    assert.equal(await code({ ...amend, content: NOTE }), "amendment_exists");
    const { record } = await read(made.id);
    assert.deepEqual(
      [record.amendsId, record.amendsVersion, record.version, record.status],
      [recordId, "2", "1", "draft"],
    );

    // The record it amends is withdrawn, so the amendment has nothing left to correct.
    const withdraw = {
      kind: "enter_in_error",
      expectedVersion: "2",
      reason: "Wrong chart",
    } as const;
    assert.equal(await code({ ...withdraw, recordId }), "3");
    const sign = { kind: "sign", recordId: made.id, expectedVersion: "1" } as const;
    assert.equal(await code(sign, colleague), "amendment_source_changed");
  });

  void it("takes the place of an amendment that was itself a mistake", async () => {
    const recordId = await signed();
    const amend = { kind: "amend", recordId, expectedVersion: "2", content: NOTE } as const;
    const first = await send(amend);
    assert.ok(first.ok);
    assert.equal(
      await code({
        kind: "enter_in_error",
        recordId: first.id,
        expectedVersion: "1",
        reason: "Typed twice",
      }),
      "2",
    );
    assert.equal(await code(amend), "1");
  });

  void it("withdraws a record with its reason, and keeps what it said", async () => {
    const colleague = await practice.medplum.staff("staff", "Blair Example");
    const recordId = await signed();
    const withdraw = {
      kind: "enter_in_error",
      recordId,
      expectedVersion: "2",
      reason: "Wrong chart",
    } as const;
    assert.equal(await code(withdraw, colleague), "forbidden");
    await letSign(author.id, false, "1");
    // Its author may no longer sign, so may no longer take back a signature either.
    assert.equal(await code(withdraw), "forbidden");
    assert.equal(await code(withdraw, practice.admin), "3");
    assert.equal(
      await code({ ...withdraw, expectedVersion: "3" }, practice.admin),
      "already_entered_in_error",
    );
    const { record } = await read(recordId);
    assert.equal(record.status, "entered_in_error");
    assert.equal(record.errorReason, "Wrong chart");
    assert.equal(record.noteText, NOTE.noteText);
    assert.equal(record.signature?.email, author.email);
  });

  void it("answers a repeated command once, and only while it may still be given", async () => {
    await letSign(author.id);
    const recordId = await create();
    const key = randomUUID();
    const sign = { kind: "sign", recordId, expectedVersion: "1" } as const;
    const [one, two] = await Promise.all([send(sign, { key }), send(sign, { key })]);
    assert.ok(one.ok);
    assert.deepEqual(two, one);
    const changed = await send({ ...sign, expectedVersion: "2" }, { key });
    assert.equal("code" in changed && changed.code, "idempotency_conflict");
    await letSign(author.id, false, "1");
    const later = await send(sign, { key });
    assert.equal("code" in later && later.code, "signing_not_enabled");
  });

  void it("settles a signature and the end of its permission one after the other", async () => {
    await letSign(author.id);
    const recordId = await create();
    const [signature, revoked] = await Promise.all([
      code({ kind: "sign", recordId, expectedVersion: "1" }),
      letSign(author.id, false, "1"),
    ]);
    assert.equal(revoked, "2");
    assert.ok(signature === "2" || signature === "signing_not_enabled");
    const { status } = (await read(recordId)).record;
    assert.equal(status, signature === "2" ? "signed" : "draft");
  });

  void it("lets no write through the service change what was signed", async () => {
    const recordId = await signed();
    const connection = await connectAs("clinical");
    const document = await new FhirReader(connection).read("DocumentReference", recordId);
    assert.ok(document !== null);
    const attempts = [
      { ...document, description: "Another title" },
      { ...document, docStatus: "preliminary" as const },
      {
        ...document,
        subject: { reference: `Patient/${await addPatient(practice, "Sam Example")}` },
      },
    ];
    for (const next of attempts) {
      const tx = new Transaction();
      tx.update(document, next);
      // One after another, so that each is refused for what it is.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await assert.rejects(tx.commit(connection), { name: "MedplumFailure", kind: "refused" });
    }
    const provenance = await practice.medplum.records.all("Provenance");
    assert.equal(provenance.length, 1);
    assert.equal(provenance[0].target[0].reference, `DocumentReference/${recordId}`);
  });

  void it("lists by title, kind and status without what the notes say", async () => {
    const recordId = await signed();
    await create({ ...NOTE, title: "100% follow-up" });
    await create(DOCUMENT);
    const all = await list();
    assert.equal(all.total, 3);
    assert.equal(all.canSign, true);
    assert.ok(!JSON.stringify(all).includes("Fictional “quoted”"));
    const titles = async (over: object) => (await list(over)).records.map(({ title }) => title);
    assert.deepEqual(await titles({ query: "100%" }), ["100% follow-up"]);
    assert.deepEqual(await titles({ kind: "document_reference" }), ["Outside report"]);
    assert.deepEqual(
      (await list({ status: "signed" })).records.map(({ id }) => id),
      [recordId],
    );
    const first = await list({ limit: 2 });
    const second = await list({ limit: 2, after: first.next });
    assert.equal(second.next, null);
    assert.equal(new Set([...first.records, ...second.records].map(({ id }) => id)).size, 3);
    const nobody = await listClinicalRecords(author, { patientId: randomUUID() }, practice.reader);
    assert.equal("code" in nobody && nobody.code, "patient_not_found");
  });

  void it("pages through a long history", async () => {
    const recordId = await create();
    for (let version = 1; version <= 21; version += 1) {
      const expectedVersion = String(version);
      const content = { ...NOTE, noteText: `Version ${version + 1}` };
      // Each edit starts from the one before it.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await send({ kind: "update_draft", recordId, expectedVersion, content });
    }
    const newest = (await read(recordId)).history;
    assert.deepEqual([newest.total, newest.items.length, newest.nextVersion], [22, 20, "3"]);
    const oldest = (await read(recordId, newest.nextVersion)).history;
    assert.deepEqual(
      [oldest.items.map(({ version }) => version), oldest.nextVersion],
      [["2", "1"], null],
    );
  });

  void it("shows an administrator who may sign, a page at a time", async () => {
    await letSign(author.id);
    const refused = await listClinicalSigners(author, {}, practice.reader);
    assert.equal("code" in refused && refused.code, "forbidden");
    const signers = await listClinicalSigners(practice.admin, { limit: 1 }, practice.reader);
    assert.ok(signers.ok);
    assert.equal(signers.total, 2);
    const rest = await listClinicalSigners(
      practice.admin,
      { afterUserId: signers.nextUserId },
      practice.reader,
    );
    assert.ok(rest.ok);
    const everyone = [...signers.signers, ...rest.signers];
    assert.deepEqual(
      new Set(everyone.map(({ email, enabled, version }) => `${email} ${enabled} ${version}`)),
      new Set([`${author.email} true 1`, `${practice.admin.email} false 0`]),
    );
    const own = everyone.find(({ userId }) => userId === author.id);
    assert.equal(own?.configuredBy, practice.admin.id);
  });

  void it("says closed, not empty, to someone whose access leaves clinical records out", async () => {
    // The identity that handles requests may read patients, and nothing clinical.
    const outsider = new FhirReader(await connectAs("settings"));
    const answer = await listClinicalRecords(author, { patientId }, outsider);
    assert.equal("code" in answer && answer.code, "forbidden");
  });

  void it("writes down who looked", async () => {
    const recordId = await create();
    await read(recordId);
    await list();
    const evidence = (await practice.medplum.records.all("AuditEvent"))
      .filter((event) => hasResourceType(event, "AuditEvent"))
      .filter(({ type }) => type.code === "access")
      .map(({ subtype, entity }) => [subtype?.[0].code, entity?.[0].what?.reference] as const);
    assert.deepEqual(
      new Map(evidence),
      new Map([
        ["clinical.read", `DocumentReference/${recordId}`],
        ["clinical.list", `Patient/${patientId}`],
      ]),
    );
  });
});
