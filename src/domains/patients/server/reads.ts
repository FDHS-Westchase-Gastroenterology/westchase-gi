import "server-only";

import type { z } from "zod";

import { fromDocument } from "@/domains/clinical/server/clinical-record";
import type { StoredClinicalRecord } from "@/domains/clinical/server/clinical-record";
import {
  findPeopleInputSchema,
  patientReadInputSchema,
  patientSearchInputSchema,
} from "@/domains/patients/contract";
import type {
  FindPeopleOutcome,
  FoundPerson,
  PatientReadOutcome,
  PatientRevision,
  PatientSearchOutcome,
  PatientSummary,
  PatientVisit,
  PersonStanding,
} from "@/domains/patients/contract";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { homeLineIn } from "@/domains/requests/server/home-list";
import { readRequesters } from "@/domains/requests/server/request-intake";
import { fromTask, inStates, REQUEST_TASKS } from "@/domains/requests/server/request-task";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import { known, readPractice } from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import {
  fromAppointment,
  HELD_STATUSES,
  inStatuses,
} from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { personIn, readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { MedplumFailure } from "@/platform/medplum/failure";
import { stringIn } from "@/platform/medplum/fhir";
import { literal } from "@/platform/medplum/search";
import type { FhirReader, SearchParams } from "@/platform/medplum/search";
import { answerRead, readerOf } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { digitsOf, nameKey, phoneQuery, startsWords } from "@/platform/text/search-key";
import { dayStart } from "@/platform/time/practice-clock";
import { practiceDate } from "@/platform/time/week-calendar";

import { fromPatient, toSummary } from "./patient-record";
import type { StoredPatient } from "./patient-record";

type SearchInput = z.output<typeof patientSearchInputSchema>;
type ReadOutcome = PatientReadOutcome;
type PatientAnswer = Extract<ReadOutcome, { ok: true }>;

/** How many versions, linked requests and visits one read of a record carries. */
const HISTORY_PAGE = 50;
const LINKS_PAGE = 50;
const VISITS_PAGE = 100;

/* Searching the registry. */

const holds = ({ name, email, phone }: StoredPatient, words: string) =>
  [name, email ?? "", phone ?? "", digitsOf(phone ?? "")].join(" ").toLowerCase().includes(words);

const inListOrder = (
  a: { readonly name: string; readonly id: string },
  b: { readonly name: string; readonly id: string },
) => {
  const [left, right] = [a.name.toLowerCase(), b.name.toLowerCase()];
  if (left !== right) return left < right ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

async function candidates(
  reader: FhirReader,
  { query, archived }: Pick<SearchInput, "archived" | "query">,
): Promise<readonly StoredPatient[]> {
  const active = String(!archived);
  const word = query
    .split(/\s+/u)
    .reduce((longest, one) => (one.length > longest.length ? one : longest), "");
  const fields = word === "" ? [null] : (["name", "email", "phone"] as const);
  const found = await Promise.all(
    fields.map(async (field) =>
      reader.all("Patient", {
        active,
        ...(field === null ? {} : { [`${field}:contains`]: literal(word) }),
      }),
    ),
  );
  const patients = new Map(
    found.flatMap(({ matches }) => matches).map((patient) => [patient.id, patient]),
  );
  return [...patients.values()].map((patient) => fromPatient(patient));
}

async function assembleSearch(
  reader: FhirReader,
  { query, archived, limit, after }: SearchInput,
): Promise<PatientSearchOutcome> {
  const words = query.toLowerCase();
  const matching = (await candidates(reader, { query, archived }))
    .filter((patient) => holds(patient, words))
    .toSorted(inListOrder);
  const rest =
    after === null ? matching : matching.filter((patient) => inListOrder(patient, after) > 0);
  const page = rest.slice(0, limit);
  const last = page.at(-1);
  return {
    ok: true,
    total: matching.length,
    patients: page.map((patient) => toSummary(patient)),
    next: last === undefined || rest.length <= limit ? null : { name: last.name, id: last.id },
  };
}

/** Patients by any part of a name, an address or a number, a page at a time. */
export const searchPatients = readerOf({
  action: "patients.search",
  input: patientSearchInputSchema,
  invalid: { ok: false, code: "invalid_command" },
  assemble: assembleSearch,
  shows: ({ patients }) => ({ count: patients.length }),
});

/* One patient's record. */

function toRevision(
  after: StoredPatient,
  before: StoredPatient | undefined,
  staff: StaffDirectory,
): PatientRevision {
  const { command, requestId, by, at } = after.change;
  const id = stringIn(after.resource, "change");
  if (id === null) throw new MedplumFailure("integrity");
  return {
    id,
    version: String(after.version),
    command,
    before: before === undefined ? null : toSummary(before),
    after: toSummary(after),
    requestId,
    actor: personIn(staff, by),
    occurredAt: at,
  };
}

function historyPage(
  versions: readonly StoredPatient[],
  before: string | null,
  staff: StaffDirectory,
): PatientAnswer["history"] | null {
  const start = before === null ? 0 : versions.findIndex((one) => String(one.version) === before);
  if (start < 0) return null;
  const end = start + HISTORY_PAGE;
  return {
    items: versions
      .slice(start, end)
      .map((version, index) => toRevision(version, versions.at(start + index + 1), staff)),
    total: versions.length,
    next: versions.at(end)?.version.toString() ?? null,
  };
}

function linksPage(
  requests: readonly StoredRequest[],
  after: string | null,
): PatientAnswer["requests"] {
  const rest = requests
    .toSorted((a, b) => (a.id < b.id ? -1 : 1))
    .filter(({ id }) => after === null || id > after);
  const page = rest.slice(0, LINKS_PAGE);
  return {
    items: page.map(({ id, link, receivedAt, work }) => {
      if (link === null) throw new MedplumFailure("integrity");
      return {
        requestId: id,
        linkedAt: link.at,
        linkedBy: "id" in link.by ? link.by.id : null,
        receivedAt,
        state: work.state,
      };
    }),
    total: requests.length,
    nextRequestId: rest.length > LINKS_PAGE ? (page.at(-1)?.id ?? null) : null,
  };
}

/** A visit with the names it is listed under. */
function named(visit: Visit, { providers, offices, types }: Practice): PatientVisit {
  const provider = known(providers, visit.providerId);
  const office = known(offices, visit.officeId);
  const type = known(types, visit.typeId);
  return {
    id: visit.id,
    startsAt: visit.startsAt,
    endsAt: visit.endsAt,
    status: visit.status,
    version: String(visit.version),
    sourceRequestId: visit.requestId,
    providerId: provider.id,
    providerName: provider.name,
    locationId: office.id,
    locationName: office.name,
    appointmentTypeId: type.id,
    appointmentTypeName: type.name,
  };
}

async function readPatientCore(reader: FhirReader, patientId: string) {
  const stored = await reader.read("Patient", patientId);
  if (stored === null) return null;
  const patient = `Patient/${patientId}`;
  const [tasks, visits, practice, staff] = await Promise.all([
    reader.all("Task", { ...REQUEST_TASKS, patient }),
    reader.some(
      "Appointment",
      { patient, status: HELD_STATUSES, _sort: "-date,_id" },
      { count: VISITS_PAGE },
    ),
    readPractice(reader),
    readStaffDirectory(reader),
  ]);
  return {
    patient: toSummary(fromPatient(stored)),
    requests: tasks.matches.map((task) => fromTask(task)),
    visits: visits.matches.map((visit) => named(fromAppointment(visit), practice)),
    visitsTotal: visits.total,
    staff,
  };
}

async function assembleRecord(
  reader: FhirReader,
  { patientId, historyBefore, linksAfter }: z.output<typeof patientReadInputSchema>,
): Promise<ReadOutcome> {
  const [core, versions] = await Promise.all([
    readPatientCore(reader, patientId),
    reader.history("Patient", patientId),
  ]);
  if (core === null) return { ok: false, code: "not_found" };
  const history = historyPage(
    versions.map((version) => fromPatient(version)),
    historyBefore,
    core.staff,
  );
  if (history === null) return { ok: false, code: "invalid_command" };
  return {
    ok: true,
    patient: core.patient,
    history,
    requests: linksPage(core.requests, linksAfter),
    appointments: { items: core.visits, total: core.visitsTotal },
  };
}

/** One patient: who they are, what changed, their requests, and their visits latest first. */
export const readPatient = readerOf({
  action: "patient.read",
  input: patientReadInputSchema,
  invalid: { ok: false, code: "invalid_command" },
  assemble: assembleRecord,
  shows: (_answer, { patientId }) => ({ about: `Patient/${patientId}` }),
});

export type ScheduleClinicalList =
  | {
      readonly ok: true;
      readonly total: number;
      readonly items: readonly {
        readonly id: string;
        readonly title: string;
        readonly serviceDate: string | null;
        readonly status: "draft" | "signed" | "entered_in_error";
      }[];
    }
  | { readonly ok: false; readonly forbidden: boolean };

export interface SchedulePatientRecord {
  readonly patient: PatientSummary;
  readonly visits: readonly PatientVisit[];
  readonly requestLine: HomeLine | null;
  readonly requestTotal: number;
  readonly notes: ScheduleClinicalList;
  readonly documents: ScheduleClinicalList;
}

export type SchedulePatientOutcome =
  | { readonly ok: true; readonly record: SchedulePatientRecord }
  | { readonly ok: false; readonly code: "not_found" | "unavailable" };

function splitClinical(
  records: readonly StoredClinicalRecord[] | { readonly forbidden: boolean },
  kind: "document_reference" | "note",
): ScheduleClinicalList {
  if ("forbidden" in records) return { ok: false, forbidden: records.forbidden };
  const matching = records
    .filter((record) => record.content.kind === kind)
    .toSorted(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  return {
    ok: true,
    total: matching.length,
    items: matching.slice(0, 50).map(({ id, content, status }) => ({
      id,
      title: content.title,
      serviceDate: content.serviceDate,
      status,
    })),
  };
}

/** Single-snapshot read for Schedule's patient sheet: patient, visits, latest request, notes, documents. */
export async function readSchedulePatientRecord(
  actor: Pick<Actor, "id">,
  patientId: string,
  reader?: FhirReader,
): Promise<SchedulePatientOutcome> {
  return answerRead(actor, {
    action: "patient.read",
    reader,
    shows: () => ({ about: `Patient/${patientId}` }),
    assemble: async (fhir): Promise<SchedulePatientOutcome> => {
      const [core, clinical] = await Promise.all([
        readPatientCore(fhir, patientId),
        fhir.all("DocumentReference", { patient: `Patient/${patientId}` }).then(
          ({ matches }) => matches.map((doc) => fromDocument(doc)),
          (error: unknown) => ({
            forbidden: error instanceof MedplumFailure && error.kind === "refused",
          }),
        ),
      ]);
      if (core === null) return { ok: false, code: "not_found" };
      const latest = core.requests.reduce<StoredRequest | null>(
        (best, one) => (best === null || one.receivedAt > best.receivedAt ? one : best),
        null,
      );
      const requestLine =
        latest === null ? null : await homeLineIn(fhir, latest.id, core.staff, new Date());
      return {
        ok: true,
        record: {
          patient: core.patient,
          visits: core.visits,
          requestLine,
          requestTotal: core.requests.length,
          notes: splitClinical(clinical, "note"),
          documents: splitClinical(clinical, "document_reference"),
        },
      };
    },
  });
}

/* The Schedule's people search: registered patients and unregistered open requests. */

type Sought =
  | { readonly kind: "name"; readonly words: readonly string[] }
  | { readonly kind: "phone"; readonly digits: string };

function soughtIn(typed: string): Sought | null {
  const query = typed.trim();
  if (query.length < 2) return null;
  if (/\p{L}/u.test(query)) {
    const words = nameKey(query)
      .split(" ")
      .filter((word) => word !== "");
    return words.length === 0 ? null : { kind: "name", words };
  }
  const digits = phoneQuery(query);
  return digits.length < 2 ? null : { kind: "phone", digits };
}

const isSought = (
  sought: Sought,
  { name, phone }: { readonly name: string; readonly phone: string | null },
) =>
  sought.kind === "name"
    ? startsWords(nameKey(name), sought.words)
    : digitsOf(phone ?? "").includes(sought.digits);

async function patientsWith(reader: FhirReader, sought: Sought): Promise<readonly StoredPatient[]> {
  const params: SearchParams =
    sought.kind === "name"
      ? { "name:contains": sought.words.map((word) => literal(word)) }
      : { "phone:contains": sought.digits };
  const { matches } = await reader.all("Patient", { active: "true", ...params });
  return matches
    .map((patient) => fromPatient(patient))
    .filter((patient) => isSought(sought, patient));
}

type Placed = FoundPerson & { readonly rank: number };

const isFinished = ({ status }: Visit) => status === "completed" || status === "no_show";

const requestStanding = ({ id, work }: StoredRequest): PersonStanding => ({
  kind: "request",
  requestId: id,
  requestStatus: work.state,
  followUpAt: work.callAgainAt,
  appointmentAt: work.appointmentAt,
});

function nextVisit(visits: readonly Visit[], now: Date) {
  const today = practiceDate(now);
  const visit = visits
    .filter(({ startsAt }) => practiceDate(new Date(startsAt)) === today)
    .toSorted((a, b) => Number(isFinished(a)) - Number(isFinished(b)))
    .at(0);
  if (visit !== undefined) return { visit, when: "today" as const };
  const next = visits.find(
    ({ status, startsAt }) => status === "scheduled" && Date.parse(startsAt) >= now.getTime(),
  );
  return next === undefined ? null : { visit: next, when: "next" as const };
}

function requestRank({ work: { state, appointmentAt } }: StoredRequest, now: Date): number {
  if (state === "new" || state === "contacted") return 2;
  if (appointmentAt === null) return 3;
  const at = new Date(appointmentAt);
  return practiceDate(at) === practiceDate(now) ? 0 : at >= now ? 1 : 3;
}

async function lastVisits(
  reader: FhirReader,
  patientIds: readonly string[],
  now: Date,
): Promise<ReadonlyMap<string, string>> {
  if (patientIds.length === 0) return new Map();
  const { matches } = await reader.all("Appointment", {
    patient: patientIds.map((id) => `Patient/${id}`).join(","),
    status: inStatuses(["checked_in", "completed"]),
    date: `lt${now.toISOString()}`,
  });
  const last = new Map<string, string>();
  for (const { patientId, startsAt } of matches.map((visit) => fromAppointment(visit))) {
    const knownAt = last.get(patientId);
    if (knownAt === undefined || knownAt < startsAt) last.set(patientId, startsAt);
  }
  return last;
}

async function readStanding(reader: FhirReader, patientIds: readonly string[], now: Date) {
  const [tasks, appointments, practice] = await Promise.all([
    reader.all("Task", {
      ...REQUEST_TASKS,
      "business-status": inStates(["new", "contacted", "booked"]),
    }),
    patientIds.length === 0
      ? []
      : reader.batched(
          "Appointment",
          patientIds.map((id) => `Patient/${id}`),
          "patient",
          {
            status: HELD_STATUSES,
            date: `ge${new Date(dayStart(practiceDate(now))).toISOString()}`,
          },
        ),
    readPractice(reader),
  ]);
  const visits = appointments
    .map((visit) => fromAppointment(visit))
    .toSorted((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  const requests = tasks.matches
    .map((task) => fromTask(task))
    .toSorted((a, b) => b.receivedAt.localeCompare(a.receivedAt) || a.id.localeCompare(b.id));
  return { requests, visitsOf: Map.groupBy(visits, ({ patientId }) => patientId), practice };
}

type Standing = Awaited<ReturnType<typeof readStanding>>;

function placePatient(
  { id, name, phone }: StoredPatient,
  { requests, visitsOf, practice }: Standing,
  now: Date,
): Placed {
  const person = { kind: "patient", id, name, phone } as const;
  const next = nextVisit(visitsOf.get(id) ?? [], now);
  if (next !== null) {
    const { startsAt, status, providerName, locationName } = named(next.visit, practice);
    return {
      ...person,
      rank: next.when === "today" ? 0 : 1,
      status: {
        kind: "appointment",
        when: next.when,
        appointmentId: next.visit.id,
        startsAt,
        status,
        providerName,
        locationName,
      },
    };
  }
  const request = requests.find(
    ({ patientId, work }) =>
      patientId === id && (work.state === "new" || work.state === "contacted"),
  );
  return request === undefined
    ? { ...person, rank: 3, status: { kind: "none", lastVisitAt: null } }
    : { ...person, rank: 2, status: requestStanding(request) };
}

async function unregistered(
  reader: FhirReader,
  requests: readonly StoredRequest[],
  sought: Sought,
  now: Date,
): Promise<readonly Placed[]> {
  const unlinked = requests.filter(({ patientId }) => patientId === null);
  const requesters = await readRequesters(reader, unlinked);
  return unlinked.flatMap((request) => {
    const requester = requesters.get(request.id);
    return requester === undefined || !isSought(sought, requester)
      ? []
      : [
          {
            kind: "request" as const,
            id: request.id,
            name: requester.name,
            phone: requester.phone,
            rank: requestRank(request, now),
            status: requestStanding(request),
          },
        ];
  });
}

async function assemblePeople(
  reader: FhirReader,
  { query, limit }: z.output<typeof findPeopleInputSchema>,
): Promise<FindPeopleOutcome> {
  const now = new Date();
  const sought = soughtIn(query);
  const [patients, open] = await Promise.all([
    reader.some("Patient", { active: "true" }, { count: 1 }),
    reader.some(
      "Task",
      { ...REQUEST_TASKS, "business-status": inStates(["new", "contacted", "booked"]) },
      { count: 1 },
    ),
  ]);
  const anyone = patients.total + open.total > 0;
  if (sought === null || !anyone) return { ok: true, anyone, total: 0, people: [] };

  const matching = await patientsWith(reader, sought);
  const standing = await readStanding(
    reader,
    matching.map(({ id }) => id),
    now,
  );
  const people = [
    ...matching.map((patient) => placePatient(patient, standing, now)),
    ...(await unregistered(reader, standing.requests, sought, now)),
  ].toSorted((a, b) => a.rank - b.rank || inListOrder(a, b));
  const shown = people.slice(0, limit);
  const cameBefore = await lastVisits(
    reader,
    shown.filter(({ status }) => status.kind === "none").map(({ id }) => id),
    now,
  );
  return {
    ok: true,
    anyone,
    total: people.length,
    people: shown.map(({ rank: _rank, ...person }) =>
      person.status.kind === "none"
        ? { ...person, status: { kind: "none", lastVisitAt: cameBefore.get(person.id) ?? null } }
        : person,
    ),
  };
}

/** People whose name has a word starting with each word typed, or whose phone holds the digits typed. */
export const findPeople = readerOf({
  action: "people.search",
  input: findPeopleInputSchema,
  invalid: { ok: false, code: "invalid_command" },
  assemble: assemblePeople,
  shows: ({ people }) => (people.length > 0 ? { count: people.length } : null),
});
