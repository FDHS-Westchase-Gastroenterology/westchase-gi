import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { executeBillingCommand } from "@/domains/billing/server/commands";
import { readPatientBilling } from "@/domains/billing/server/reads";
import { executeClinicalCommand } from "@/domains/clinical/server/commands";
import { listClinicalRecords, readClinicalRecord } from "@/domains/clinical/server/reads";
import { executePatientCommand } from "@/domains/patients/server/commands";
import { findPeople } from "@/domains/patients/server/find-people";
import { readPatient, searchPatients } from "@/domains/patients/server/reads";
import { addNote, executeRequestCommand } from "@/domains/requests/server/commands";
import { readHomeList } from "@/domains/requests/server/home-list";
import { processIntake } from "@/domains/requests/server/intake";
import { readFullRecord } from "@/domains/requests/server/record-reads";
import { createRequest } from "@/domains/requests/server/staff-request";
import { readRequestWorklist } from "@/domains/requests/server/worklist";
import { readAppointment } from "@/domains/scheduling/server/visits/visit-read";

import { addProvider, addType, bookingOf, bookVisit, visitCommand } from "./practice";
import type { TestPractice } from "./practice";
import { formWith, listRecipients, receiveRequest, visitor } from "./requests";

/* One fictional person in every domain, described in words that occur nowhere else, so that a
   test can look for those words wherever they must not be. */

export const PERSON = {
  name: "Quillamar Example",
  phone: "(813) 555-0199",
  email: "quillamar@mock.com",
} as const;
const BORN = "1961-03-17";
/** Something written about the person. */
const about = (what: string) => `Zephyrine ${what}`;

/** Which of the words a text holds, however it is spelled, spaced or escaped. */
export function wordsIn(text: string): readonly string[] {
  const plain = text.replaceAll(/%[\da-f]{2}/giu, (code) =>
    String.fromCodePoint(Number.parseInt(code.slice(1), 16)),
  );
  const squeezed = plain.toLowerCase().replaceAll(/[^\da-z]/gu, "");
  return [
    ...["quillamar", "zephyrine", "8135550199"].filter((word) => squeezed.includes(word)),
    ...[BORN].filter((word) => plain.includes(word)),
  ];
}

/** One person in every part of the portal, and the ids the screens open them by. */
export async function settle(practice: TestPractice) {
  const providerId = await addProvider(practice, practice.tampaId);
  const appointmentTypeId = await addType(practice, { providerIds: [providerId] });
  await listRecipients(practice.medplum, [{ email: "desk@mock.com" }]);
  const request = await receiveRequest(practice.medplum, {
    ...PERSON,
    message: about("reason"),
  });
  const patient = await executePatientCommand(practice.admin, {
    idempotencyKey: randomUUID(),
    command: { kind: "create", patient: { ...PERSON, dateOfBirth: BORN }, requestId: request.id },
  });
  assert.ok(patient.ok);
  const { patientId } = patient;
  const visit = {
    patientId,
    providerId,
    locationId: practice.tampaId,
    appointmentTypeId,
    time: "09:00",
  };
  const visitId = await bookVisit(practice, visit);
  const record = await executeClinicalCommand(practice.admin, {
    idempotencyKey: randomUUID(),
    command: {
      kind: "create",
      patientId,
      content: { kind: "note", title: about("title"), noteText: about("finding") },
    },
  });
  assert.ok(record.ok);
  const booking = await bookingOf(practice, { ...visit, time: "10:00" });
  return { requestId: request.id, patientId, visitId, recordId: record.id, booking };
}

export type Settled = Awaited<ReturnType<typeof settle>>;

/** Every way the words go in, in an order in which each works. */
export function changes(
  practice: TestPractice,
  { requestId, patientId, visitId, recordId, booking }: Settled,
) {
  const { admin } = practice;
  const once = () => ({ idempotencyKey: randomUUID() });
  return {
    "the website form": async () =>
      processIntake(
        formWith({ ...PERSON, message: about("reason") }),
        visitor(),
        true,
        () => undefined,
      ),
    "a request by phone": async () =>
      createRequest(admin, {
        ...once(),
        request: { ...PERSON, location: "tampa", time: "morning", message: about("reason") },
      }),
    "a contact attempt": async () =>
      executeRequestCommand(admin, {
        ...once(),
        requestId,
        expectedVersion: "1",
        command: {
          kind: "record_contact_attempt",
          outcome: "no_answer",
          callAgain: { kind: "tomorrow_morning" },
        },
        note: about("call"),
      }),
    "a note": async () => addNote(admin, { ...once(), requestId, note: about("note") }),
    "a new patient": async () =>
      executePatientCommand(admin, {
        ...once(),
        command: { kind: "create", patient: { ...PERSON, dateOfBirth: BORN } },
      }),
    "a changed patient": async () =>
      executePatientCommand(admin, {
        ...once(),
        command: {
          kind: "update",
          patientId,
          expectedVersion: "1",
          patient: { ...PERSON, name: "Quillamar B. Example", dateOfBirth: BORN },
        },
      }),
    "a booking": async () => visitCommand(practice, booking),
    "a cancellation": async () =>
      visitCommand(practice, {
        kind: "cancel",
        id: visitId,
        expectedVersion: "1",
        reason: about("cancellation"),
      }),
    "a clinical note": async () =>
      executeClinicalCommand(admin, {
        ...once(),
        command: {
          kind: "update_draft",
          recordId,
          expectedVersion: "1",
          content: { kind: "note", title: about("title"), noteText: about("second finding") },
        },
      }),
    "a document": async () =>
      executeClinicalCommand(admin, {
        ...once(),
        command: {
          kind: "create",
          patientId,
          content: {
            kind: "document_reference",
            title: about("scan"),
            documentSource: about("imaging"),
            documentReference: about("0001"),
          },
        },
      }),
    "a charge": async () =>
      executeBillingCommand(admin, {
        ...once(),
        command: {
          kind: "charge",
          patientId,
          expectedVersion: "0",
          description: about("charge"),
          amountCents: 12_500,
          serviceDate: "2026-12-01",
        },
      }),
  };
}

/** Every screen that shows them. */
export function screens(
  { admin, reader }: TestPractice,
  { requestId, patientId, visitId, recordId }: Settled,
) {
  const now = new Date();
  return {
    "the home list": async () => readHomeList(admin, { linked: requestId, now }, reader),
    "a search of the worklist": async () =>
      readRequestWorklist(admin, { query: "Quillamar" }, now, reader),
    "a request": async () => readFullRecord(admin, requestId, reader),
    "a search for people": async () => findPeople(admin, { query: PERSON.phone }, reader),
    "a search of the registry": async () => searchPatients(admin, { query: "Quillamar" }, reader),
    "a patient": async () => readPatient(admin, { patientId }, reader),
    "a visit": async () => readAppointment(admin, visitId, reader),
    "the clinical list": async () => listClinicalRecords(admin, { patientId }, reader),
    "a clinical record": async () =>
      readClinicalRecord(admin, { recordId, beforeVersion: null }, reader),
    "an account": async () => readPatientBilling(admin, { patientId }, reader),
  };
}
