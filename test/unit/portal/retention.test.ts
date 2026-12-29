import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import { bookCard } from "@/domains/booking/server/book";
import { addNote, executeRequestCommand } from "@/domains/requests/server/commands";
import { readFullRecords } from "@/domains/requests/server/record-reads";
import {
  disposeRequest,
  previewRetention,
  setLegalHold,
} from "@/domains/requests/server/retention";
import { connectAs } from "@/platform/medplum/clients";
import type { Identity } from "@/platform/medplum/clients";
import { codeable, isRecord } from "@/platform/medplum/fhir";
import type { Person, Stored, Task } from "@/platform/medplum/fhir";
import { RECORD, SYSTEM } from "@/platform/medplum/names";
import { FhirReader } from "@/platform/medplum/search";

import { addPlace, cardBooking, setClock, startPractice, visitWith } from "../../support/practice";
import type { TestPractice } from "../../support/practice";
import {
  decideRequest,
  listRecipients,
  PATIENT,
  receiveRequest,
  requestWith,
  takeRequest,
} from "../../support/requests";

/* How long the practice keeps requests (ARCHITECTURE.md): what the rules would apply to, what a
   legal hold protects, and what an authorized early disposal leaves behind. */

const REASON = "Fictional records request 12";
const AUTHORIZATION = "PRIV-2027/014";

void describe("the retention of requests", () => {
  let practice: TestPractice;

  beforeEach(async () => {
    practice = await startPractice();
  });

  const admin = () => practice.admin.id;
  const close = async (requestId: string) =>
    decideRequest(practice.admin, requestId, {
      kind: "record_contact_and_close",
      outcome: "voicemail",
    });
  const book = async (requestId: string) => {
    const place = await addPlace(practice);
    const booking = await cardBooking(practice, place, requestId);
    assert.deepEqual(await bookCard(practice.admin, booking, practice.reader), { ok: true });
  };
  /** What the rules apply to at some moment, read the way the routine worker reads. */
  const previewAt = async (moment: string) => {
    const now = new Date(moment);
    setClock(moment);
    return previewRetention(new FhirReader(await connectAs("reconciliation-job")), now);
  };
  const hold = async (requestId: string, held: boolean) =>
    setLegalHold(admin(), { requestId, held, reason: REASON });
  const dispose = async (requestId: string, authorization = AUTHORIZATION) =>
    disposeRequest(admin(), { requestId, authorization });
  const audits = async (action: string) =>
    (await practice.medplum.records.all("AuditEvent")).filter(
      ({ subtype }) => subtype?.at(0)?.code === action,
    );

  void it("counts closed requests after 180 days, booked ones after a year, and no others", async () => {
    const [open, closed, booked, held] = [
      await takeRequest(practice.admin, "Olive Open"),
      await takeRequest(practice.admin, "Cleo Closed"),
      await takeRequest(practice.admin, "Bo Booked"),
      await takeRequest(practice.admin, "Hal Held"),
    ];
    await Promise.all([close(closed), close(held)]);
    await book(booked);
    assert.deepEqual(await hold(held, true), { ok: true, changed: true });

    const early = await previewAt("2027-07-03T14:59:00Z");
    assert.deepEqual([early.unconverted, early.converted, early.held], [[], [], [held]]);
    const half = await previewAt("2027-07-03T15:01:00Z");
    assert.deepEqual([half.unconverted, half.converted], [[closed], []]);
    // The visit is two days after it was confirmed, and the later of the two counts.
    assert.deepEqual((await previewAt("2028-01-05T15:00:00Z")).converted, []);
    const year = await previewAt("2028-01-06T14:01:00Z");
    assert.deepEqual([year.converted, year.unclassified, year.audits], [[booked], [], 0]);
    assert.ok(![...year.converted, ...year.unconverted].includes(open));
    const six = await previewAt("2033-01-05T15:00:00Z");
    assert.ok(six.audits > 0);
    // A server that keeps its own record of requests has more of them than the portal's.
    const all = (await practice.medplum.records.all("AuditEvent")).filter(
      ({ type }) => type.system === SYSTEM.audit,
    );
    const kept = all.filter(({ entity = [] }) =>
      entity.some(({ what }) => what?.reference === `Task/${held}`),
    );
    assert.equal(six.audits, all.length - kept.length);

    // A non-portal Medplum audit referencing a held task never undercounts portal audits.
    await practice.medplum.records.create({
      resourceType: "AuditEvent",
      type: { system: "http://terminology.hl7.org/CodeSystem/audit-event-type", code: "rest" },
      recorded: "2027-01-04T15:00:00Z",
      agent: [{ requestor: true }],
      source: { observer: { display: "medplum" } },
      entity: [{ what: { reference: `Task/${held}` } }],
    });
    assert.equal((await previewAt("2033-01-05T15:00:00Z")).audits, six.audits);
  });

  void it("places and releases a hold once, with the reason beside it and not in the log", async () => {
    const requestId = await takeRequest(practice.admin);
    assert.deepEqual(await hold(requestId, false), { ok: true, changed: false });
    assert.deepEqual(await hold(requestId, true), { ok: true, changed: true });
    assert.deepEqual(await hold(requestId, true), { ok: true, changed: false });
    assert.notEqual((await requestWith(practice.medplum, requestId)).heldAt, null);
    assert.deepEqual(await dispose(requestId), { ok: false, code: "held" });
    assert.deepEqual(await hold(requestId, false), { ok: true, changed: true });
    assert.equal((await requestWith(practice.medplum, requestId)).heldAt, null);

    const holds = (await practice.medplum.records.all("Basic")).filter((one) =>
      isRecord(one, RECORD.hold),
    );
    assert.equal(holds.length, 1);
    assert.equal(JSON.stringify(holds).split(REASON).length - 1, 2);
    const placed = await audits("request.legal_hold_place");
    const released = await audits("request.legal_hold_release");
    assert.deepEqual([placed.length, released.length], [1, 1]);
    assert.ok(!JSON.stringify([placed, released]).includes(REASON));
  });

  void it("asks for a reason, an authorization and an administrator", async () => {
    const requestId = await takeRequest(practice.admin);
    const robin = await practice.medplum.staff("staff", "Robin Example");
    const invalid = { ok: false, code: "invalid_command" } as const;
    for (const reason of ["", "   ", "x".repeat(201)]) {
      // Refused before anything is asked of the server.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.deepEqual(await setLegalHold(admin(), { requestId, held: true, reason }), invalid);
    }
    for (const authorization of ["", "for Maria Delgado", "-1", "x".repeat(121)]) {
      // The same.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.deepEqual(await dispose(requestId, authorization), invalid);
    }
    const forbidden = { ok: false, code: "forbidden" } as const;
    const input = { requestId, authorization: AUTHORIZATION };
    assert.deepEqual(await disposeRequest(robin.id, input), forbidden);
    assert.deepEqual(await dispose(randomUUID()), { ok: false, code: "not_found" });
    assert.deepEqual(await hold(randomUUID(), true), { ok: false, code: "not_found" });
    assert.equal((await requestWith(practice.medplum, requestId)).id, requestId);
  });

  void it("leaves nothing of the patient in a request that was disposed of", async () => {
    await listRecipients(practice.medplum, [{ email: "front.desk@mock.com" }]);
    const { id: requestId } = await receiveRequest(practice.medplum);
    await addNote(practice.admin, { requestId, note: "Fictional note about Maria" });
    const command = {
      requestId,
      expectedVersion: "1",
      idempotencyKey: randomUUID(),
      command: { kind: "record_contact_and_close", outcome: "voicemail" },
    } as const;
    assert.ok((await executeRequestCommand(practice.admin, command)).ok);
    const notices = async () =>
      (await practice.medplum.records.all("Communication")).map(({ status }) => status);
    assert.deepEqual(await notices(), ["preparation"]);

    assert.deepEqual(await dispose(requestId), { ok: true, changed: true });
    // Asked again it answers with the first result, and disposes of nothing else.
    assert.deepEqual(await dispose(requestId), { ok: true, changed: true });
    assert.deepEqual(await dispose(requestId, "PRIV-2027/015"), { ok: false, code: "not_found" });

    const left = await Promise.all(
      (
        ["Task", "Person", "QuestionnaireResponse", "Communication", "Basic", "AuditEvent"] as const
      ).map(async (type) => practice.medplum.records.all(type)),
    );
    const text = JSON.stringify(left);
    for (const word of [
      "Maria",
      "Delgado",
      PATIENT.phone,
      "555-0142",
      "5550142",
      PATIENT.email,
      PATIENT.message,
    ]) {
      assert.ok(!text.includes(word), word);
    }
    assert.deepEqual(await readFullRecords(practice.reader, [requestId]), []);
    // The notification that was still waiting never goes out.
    assert.deepEqual(await notices(), ["stopped"]);
    assert.equal(await practice.reader.read("Task", requestId), null);
    // Nor is what was answered about it repeated.
    assert.deepEqual(await executeRequestCommand(practice.admin, command), {
      ok: false,
      code: "not_found",
    });
    const [event, ...more] = await audits("request.authorized_delete");
    assert.deepEqual(more, []);
    assert.ok(JSON.stringify(event).includes(AUTHORIZATION));
  });

  void it("keeps the patient and the visit that came from it", async () => {
    const requestId = await takeRequest(practice.admin);
    await book(requestId);
    assert.deepEqual(await dispose(requestId), { ok: true, changed: true });
    const [visit] = await practice.medplum.records.all("Appointment");
    const { requestId: linked, patientId, status } = await visitWith(practice, visit.id);
    assert.deepEqual([linked, status], [null, "scheduled"]);
    const [patient] = await practice.medplum.records.all("Patient");
    assert.equal(patient.id, patientId);
  });

  void it("never both holds a request and disposes of it", async () => {
    const requestId = await takeRequest(practice.admin);
    const [held, disposed] = await Promise.all([hold(requestId, true), dispose(requestId)]);
    assert.notEqual(held.ok, disposed.ok, JSON.stringify([held, disposed]));
  });

  void it("gives nobody but the custodian's tool a way to do either", async () => {
    const requestId = await takeRequest(practice.admin);
    const [task] = await practice.medplum.records.all("Task", { _id: requestId });
    const [person] = await practice.medplum.records.all("Person");
    const isRefused = async (identity: Identity, resource: Stored<Person | Task>) => {
      const url = `${resource.resourceType}/${resource.id}`;
      const answer = await (
        await connectAs(identity)
      )
        .postBundle({
          resourceType: "Bundle",
          type: "transaction",
          entry: [{ request: { method: "PUT", url }, resource }],
        })
        .catch(String);
      assert.match(JSON.stringify(answer), /403|orbidden|refused/u, identity);
    };
    const disposed = { ...task, code: codeable(SYSTEM.task, "disposed-request") };
    await Promise.all(
      (["requests", "patients", "scheduling"] as const).map(async (identity) =>
        isRefused(identity, disposed),
      ),
    );
    await isRefused("records-custodian", { ...person, name: [{ text: "Somebody Else" }] });
  });
});
