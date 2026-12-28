import "server-only";

import type { z } from "zod";

import { patientReadInputSchema, patientSearchInputSchema } from "@/domains/patients/contract";
import type {
  patientReadOutcomeSchema,
  patientRevisionSchema,
  PatientSearchOutcome,
  PatientVisit,
} from "@/domains/patients/contract";
import { fromTask, REQUEST_TASKS } from "@/domains/requests/server/request-task";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import { readPractice } from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import { fromAppointment, HELD_STATUSES } from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { authorEmail, readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { MedplumFailure } from "@/platform/medplum/failure";
import { stringIn } from "@/platform/medplum/fhir";
import { literal } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { digitsOf } from "@/platform/text/search-key";

import { fromPatient, toSummary } from "./patient-record";
import type { StoredPatient } from "./patient-record";

type SearchInput = z.output<typeof patientSearchInputSchema>;
type ReadOutcome = z.output<typeof patientReadOutcomeSchema>;
type PatientAnswer = Extract<ReadOutcome, { ok: true }>;

/** How many versions, linked requests and visits one read of a record carries. */
const HISTORY_PAGE = 50;
const LINKS_PAGE = 50;
const VISITS_PAGE = 100;

/* Searching the registry. */

/** Everything a search of the registry looks through, as one line. */
const searchedText = ({ name, email, phone }: StoredPatient) =>
  [name, email ?? "", phone ?? "", digitsOf(phone ?? "")].join(" ").toLowerCase();

const inListOrder = (
  a: { readonly name: string; readonly id: string },
  b: { readonly name: string; readonly id: string },
) => {
  const [left, right] = [a.name.toLowerCase(), b.name.toLowerCase()];
  if (left !== right) return left < right ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/**
 * The patients who may match, found by the longest word typed: no name, address or number holds a
 * space that the line above puts between them, so whoever matches has that word in one of them.
 */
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

/** Patients by any part of a name, an address or a number, a page at a time. */
export async function searchPatients(
  actor: Pick<Actor, "id">,
  input: z.input<typeof patientSearchInputSchema>,
  reader?: FhirReader,
): Promise<PatientSearchOutcome> {
  const parsed = patientSearchInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { query, limit, after } = parsed.data;
  return answerRead<PatientSearchOutcome>(actor, {
    action: "patients.search",
    reader,
    assemble: async (fhir) => {
      const matching = (await candidates(fhir, parsed.data))
        .filter((patient) => searchedText(patient).includes(query.toLowerCase()))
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
    },
    shows: (answer) => (answer.ok ? { count: answer.patients.length } : null),
  });
}

/* One patient's record. */

function toRevision(
  after: StoredPatient,
  before: StoredPatient | undefined,
  staff: StaffDirectory,
): z.output<typeof patientRevisionSchema> {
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
    actor: { id: "id" in by ? by.id : null, email: authorEmail(staff, by) },
    occurredAt: at,
  };
}

/** A page of the record's own versions, newest first; null when the page asked for is not one. */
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
export function named(visit: Visit, { providers, offices, types }: Practice): PatientVisit {
  const provider = providers.find(({ id }) => id === visit.providerId);
  const office = offices.find(({ id }) => id === visit.officeId);
  const type = types.find(({ id }) => id === visit.typeId);
  if (provider === undefined || office === undefined || type === undefined) {
    throw new MedplumFailure("integrity");
  }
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

async function assembleRecord(
  reader: FhirReader,
  { patientId, historyBefore, linksAfter }: z.output<typeof patientReadInputSchema>,
): Promise<ReadOutcome> {
  const stored = await reader.read("Patient", patientId);
  if (stored === null) return { ok: false, code: "not_found" };
  const patient = `Patient/${patientId}`;
  const [versions, tasks, visits, practice, staff] = await Promise.all([
    reader.history("Patient", patientId),
    reader.all("Task", { ...REQUEST_TASKS, patient }),
    reader.some(
      "Appointment",
      { patient, status: HELD_STATUSES, _sort: "-date,_id" },
      { count: VISITS_PAGE },
    ),
    readPractice(reader),
    readStaffDirectory(reader),
  ]);
  const history = historyPage(
    versions.map((version) => fromPatient(version)),
    historyBefore,
    staff,
  );
  if (history === null) return { ok: false, code: "invalid_command" };
  return {
    ok: true,
    patient: toSummary(fromPatient(stored)),
    history,
    requests: linksPage(
      tasks.matches.map((task) => fromTask(task)),
      linksAfter,
    ),
    appointments: {
      items: visits.matches.map((visit) => named(fromAppointment(visit), practice)),
      total: visits.total,
    },
  };
}

/** One patient: who they are, what changed, their requests, and their visits latest first. */
export async function readPatient(
  actor: Pick<Actor, "id">,
  input: z.input<typeof patientReadInputSchema>,
  reader?: FhirReader,
): Promise<ReadOutcome> {
  const parsed = patientReadInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return answerRead<ReadOutcome>(actor, {
    action: "patient.read",
    reader,
    assemble: async (fhir) => assembleRecord(fhir, parsed.data),
    shows: (answer) => (answer.ok ? { about: `Patient/${parsed.data.patientId}` } : null),
  });
}
