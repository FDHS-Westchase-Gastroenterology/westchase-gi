import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import type { PatientCommandInput } from "@/domains/patients/contract";
import { executePatientCommand } from "@/domains/patients/server/commands";
import { findPeople } from "@/domains/patients/server/find-people";
import { readPatient, searchPatients } from "@/domains/patients/server/reads";
import { executeRequestCommand } from "@/domains/requests/server/commands";
import { SYSTEM } from "@/platform/medplum/names";

import { addPatient, addProvider, addType, bookVisit, startPractice } from "../../support/practice";
import type { TestPractice } from "../../support/practice";
import { requestWith, takeRequest } from "../../support/requests";

void describe("the patient registry", () => {
  let practice: TestPractice;
  beforeEach(async () => {
    practice = await startPractice();
  });

  const send = async (
    command: PatientCommandInput["command"],
    { actor = practice.admin, key = randomUUID() } = {},
  ) => executePatientCommand(actor, { idempotencyKey: key, command });
  const code = async (command: PatientCommandInput["command"], actor = practice.admin) => {
    const result = await send(command, { actor });
    return result.ok ? result.version : result.code;
  };
  const read = async (patientId: string, over: { historyBefore?: string } = {}) => {
    const answer = await readPatient(practice.admin, { patientId, ...over }, practice.reader);
    assert.ok(answer.ok);
    return answer;
  };
  const search = async (query: string, over: { archived?: boolean; limit?: number } = {}) => {
    const answer = await searchPatients(practice.admin, { query, ...over }, practice.reader);
    assert.ok(answer.ok);
    return answer;
  };
  const names = async (query: string, over = {}) =>
    (await search(query, over)).patients.map(({ name }) => name);

  void it("registers, corrects and archives a patient, and keeps every version", async () => {
    const id = await addPatient(practice, "Pat Example", { dateOfBirth: "1970-05-01" });
    const fields = {
      name: "Pat Q Example",
      dateOfBirth: "1970-05-02",
      phone: "(813) 555-0123",
      email: "pat@mock.com",
    };
    const update = { kind: "update", patientId: id, patient: fields } as const;
    assert.equal(await code({ ...update, expectedVersion: "1" }), "2");
    assert.equal(await code({ ...update, expectedVersion: "1" }), "stale_version");
    const archive = { kind: "set_archived", patientId: id, archived: true } as const;
    const staff = await practice.medplum.staff();
    assert.equal(await code({ ...archive, expectedVersion: "2" }, staff), "forbidden");
    assert.equal(await code({ ...archive, expectedVersion: "2" }), "3");
    assert.equal(await code({ ...archive, expectedVersion: "3" }), "unchanged");
    assert.equal(await code({ ...update, expectedVersion: "3" }), "patient_archived");

    const { patient, history } = await read(id);
    assert.deepEqual(
      { ...patient, archivedAt: patient.archivedAt !== null },
      { ...patient, ...fields, archivedAt: true, version: "3" },
    );
    assert.deepEqual(
      history.items.map(({ command, version, before, after }) => [
        command,
        version,
        before?.name ?? null,
        after.name,
      ]),
      [
        ["set_archived", "3", "Pat Q Example", "Pat Q Example"],
        ["update", "2", "Pat Example", "Pat Q Example"],
        ["create", "1", null, "Pat Example"],
      ],
    );
    assert.equal(history.items[0].actor.email, practice.admin.email);
  });

  void it("registers once however often the same form is sent", async () => {
    const key = randomUUID();
    const create = { kind: "create", patient: { name: "Pat Example" } } as const;
    const [one, two] = await Promise.all([send(create, { key }), send(create, { key })]);
    assert.ok(one.ok);
    assert.deepEqual(two, one);
    const changed = await send({ ...create, patient: { name: "Sam Example" } }, { key });
    assert.equal("code" in changed && changed.code, "idempotency_conflict");
    assert.equal((await search("")).total, 1);
  });

  void it("refuses a birthday that has not come and a phone nobody can call", async () => {
    const create = (patient: { dateOfBirth?: string; phone?: string }) =>
      ({ kind: "create", patient: { name: "Pat Example", ...patient } }) as const;
    assert.equal(await code(create({ dateOfBirth: "2027-01-05" })), "invalid_command");
    assert.equal(await code(create({ dateOfBirth: "2027-01-04" })), "1");
    assert.equal(await code(create({ phone: "555-0123" })), "invalid_command");
  });

  void it("searches by any part of a name, an address or a number", async () => {
    await addPatient(practice, "José 50%_off Núñez", { phone: "813-555-0142" });
    await addPatient(practice, "Pat Example", { email: "pat.example@mock.com" });
    const gone = await addPatient(practice, "Sam Example");
    await send({ kind: "set_archived", patientId: gone, expectedVersion: "1", archived: true });
    assert.deepEqual(await names("exam"), ["Pat Example"]);
    assert.deepEqual(await names("exam", { archived: true }), ["Sam Example"]);
    assert.deepEqual(await names("PAT EX"), ["Pat Example"]);
    assert.deepEqual(await names("pat.example@"), ["Pat Example"]);
    assert.deepEqual(await names("555-01"), ["José 50%_off Núñez"]);
    // What a search language would read as a wildcard is only a letter here.
    assert.deepEqual(await names("50%_"), ["José 50%_off Núñez"]);
    assert.deepEqual(await names("%"), ["José 50%_off Núñez"]);
    assert.deepEqual(await names("nobody"), []);
  });

  void it("pages through a list without losing or repeating anyone", async () => {
    const all = ["Ann", "bea", "Bea", "Cy", "Dee"].map((name) => `${name} Example`);
    await Promise.all(all.map(async (name) => addPatient(practice, name)));
    const seen: string[] = [];
    let after: { name: string; id: string } | null = null;
    do {
      // Each page starts where the one before it ended.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const page: Awaited<ReturnType<typeof searchPatients>> = await searchPatients(
        practice.admin,
        { limit: 2, after },
        practice.reader,
      );
      assert.ok(page.ok);
      assert.equal(page.total, 5);
      seen.push(...page.patients.map(({ id }) => id));
      after = page.next;
    } while (after !== null);
    assert.equal(new Set(seen).size, 5);
    assert.equal(seen.length, 5);
  });

  void it("links a request to a patient and takes it off again", async () => {
    const id = await addPatient(practice);
    const requestId = await takeRequest(practice.admin);
    const link = { kind: "link_request", patientId: id, requestId } as const;
    assert.equal(await code({ ...link, expectedVersion: "1" }), "2");
    assert.equal(await code({ ...link, expectedVersion: "2" }), "request_link_conflict");
    const { requests } = await read(id);
    assert.deepEqual(
      requests.items.map((one) => [one.requestId, one.linkedBy, one.state]),
      [[requestId, practice.admin.id, "new"]],
    );
    // Linking says whose request it is and nothing about the work on it.
    assert.equal((await requestWith(practice.medplum, requestId)).version, 1);
    const other = await addPatient(practice, "Sam Example");
    const unlink = { ...link, kind: "unlink_request" } as const;
    assert.equal(
      await code({ ...unlink, patientId: other, expectedVersion: "1" }),
      "request_link_conflict",
    );
    assert.equal(await code({ ...unlink, expectedVersion: "2" }), "3");
    assert.deepEqual((await read(id)).requests.items, []);
  });

  void it("lets one of two people link a request", async () => {
    const [one, two] = [await addPatient(practice), await addPatient(practice, "Sam Example")];
    const requestId = await takeRequest(practice.admin);
    const results = await Promise.all(
      [one, two].map(async (patientId) =>
        code({ kind: "link_request", patientId, requestId, expectedVersion: "1" }),
      ),
    );
    assert.deepEqual(results.toSorted(), ["2", "request_link_conflict"]);
  });

  void it("finds people by where they stand today", async () => {
    const typeId = await addType(practice);
    const providerId = await addProvider(practice, practice.tampaId);
    const book = async (patientId: string, date: string, time: string) =>
      bookVisit(practice, {
        patientId,
        providerId,
        locationId: practice.tampaId,
        appointmentTypeId: typeId,
        date,
        time,
      });
    const today = await addPatient(practice, "Tess Delgado", { phone: "813-555-0190" });
    const later = await addPatient(practice, "Ana Delgado");
    await addPatient(practice, "Nora Delgado");
    await addPatient(practice, "Pat Example");
    await book(today, "2027-01-04", "11:00");
    await book(later, "2027-01-06", "09:00");
    const open = await takeRequest(practice.admin, "Maria Delgado");
    const closed = await takeRequest(practice.admin, "Zoe Delgado");
    await executeRequestCommand(practice.admin, {
      requestId: closed,
      expectedVersion: "1",
      idempotencyKey: randomUUID(),
      command: { kind: "close_request", reason: "not_actionable" },
    });
    const find = async (query: string) => {
      const answer = await findPeople(practice.admin, { query }, practice.reader);
      assert.ok(answer.ok);
      return answer;
    };
    const { people, anyone } = await find("del");
    assert.equal(anyone, true);
    assert.deepEqual(
      people.map(({ name, kind, status }) => [
        name,
        kind,
        status.kind === "appointment" ? status.when : status.kind,
      ]),
      [
        ["Tess Delgado", "patient", "today"],
        ["Ana Delgado", "patient", "next"],
        ["Maria Delgado", "request", "request"],
        ["Nora Delgado", "patient", "none"],
      ],
    );
    assert.equal(people[2].id, open);
    assert.deepEqual(
      (await find("0190")).people.map(({ name }) => name),
      ["Tess Delgado"],
    );
    // A name is found by how its words start, not by what is inside them.
    assert.deepEqual((await find("elgado")).people, []);
    assert.deepEqual((await find("d")).people, []);
  });

  void it("records who looked, and never what they typed or found", async () => {
    await addPatient(practice, "Pat Canary");
    await search("Canary");
    await findPeople(practice.admin, { query: "Canary" }, practice.reader);
    const looked = (await practice.medplum.records.all("AuditEvent")).filter(
      ({ type }) => type.system === SYSTEM.audit && type.code === "access",
    );
    assert.deepEqual(
      new Set(looked.flatMap(({ subtype }) => subtype?.map((one) => one.code))),
      new Set(["patients.search", "people.search"]),
    );
    assert.equal(JSON.stringify(looked).includes("Canary"), false);
  });
});
