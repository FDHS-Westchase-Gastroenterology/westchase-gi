import "server-only";

import type { z } from "zod";

import { findPeopleInputSchema } from "@/domains/patients/contract";
import type { FindPeopleOutcome, FoundPerson, PersonStanding } from "@/domains/patients/contract";
import { readRequesters } from "@/domains/requests/server/request-intake";
import { fromTask, inStates, REQUEST_TASKS } from "@/domains/requests/server/request-task";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import { readPractice } from "@/domains/scheduling/server/practice";
import {
  fromAppointment,
  HELD_STATUSES,
  inStatuses,
} from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { literal } from "@/platform/medplum/search";
import type { FhirReader, SearchParams } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { digitsOf, nameKey, phoneQuery, startsWords } from "@/platform/text/search-key";
import { dayStart } from "@/platform/time/practice-clock";
import { practiceDate } from "@/platform/time/week-calendar";

import { fromPatient } from "./patient-record";
import type { StoredPatient } from "./patient-record";
import { named } from "./reads";

/* The Schedule's search: registered patients, and the people behind open requests nobody has
   registered yet, each with where they stand now. They stay two lists of people here: that two
   entries are one person is for staff to say. */

/** What was typed: words of a name, or digits of a number; null when it is too little of either. */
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
  // The server narrows by every word; that each one starts a word of the name is checked here.
  const params: SearchParams =
    sought.kind === "name"
      ? { "name:contains": sought.words.map((word) => literal(word)) }
      : { "phone:contains": sought.digits };
  const { matches } = await reader.all("Patient", { active: "true", ...params });
  return matches
    .map((patient) => fromPatient(patient))
    .filter((patient) => isSought(sought, patient));
}

/** Whom a day at the front desk needs first: today, then to come, then waiting for a call. */
type Placed = FoundPerson & { readonly rank: number };

const isFinished = ({ status }: Visit) => status === "completed" || status === "no_show";

const requestStanding = ({ id, work }: StoredRequest): PersonStanding => ({
  kind: "request",
  requestId: id,
  requestStatus: work.state,
  followUpAt: work.callAgainAt,
  appointmentAt: work.appointmentAt,
});

/** The first visit from now that still stands, today's before any other. */
function nextVisit(visits: readonly Visit[], now: Date) {
  const today = practiceDate(now);
  const isToday = ({ startsAt }: Visit) => practiceDate(new Date(startsAt)) === today;
  const visit = visits
    .filter(isToday)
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
  if (practiceDate(at) === practiceDate(now)) return 0;
  return at >= now ? 1 : 3;
}

const inOrder = (a: Placed, b: Placed) => {
  const [left, right] = [a.name.toLowerCase(), b.name.toLowerCase()];
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (left !== right) return left < right ? -1 : 1;
  return a.id < b.id ? -1 : 1;
};

/** When each of these patients last came in. */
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
    const known = last.get(patientId);
    if (known === undefined || known < startsAt) last.set(patientId, startsAt);
  }
  return last;
}

/** Every open request, and the visits from the start of today on. */
async function readStanding(reader: FhirReader, now: Date) {
  const [tasks, appointments, practice] = await Promise.all([
    reader.all("Task", {
      ...REQUEST_TASKS,
      "business-status": inStates(["new", "contacted", "booked"]),
    }),
    reader.all("Appointment", {
      status: HELD_STATUSES,
      date: `ge${new Date(dayStart(practiceDate(now))).toISOString()}`,
    }),
    readPractice(reader),
  ]);
  const visits = appointments.matches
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

async function assemble(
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

  const [matching, standing] = await Promise.all([
    patientsWith(reader, sought),
    readStanding(reader, now),
  ]);
  const people = [
    ...matching.map((patient) => placePatient(patient, standing, now)),
    ...(await unregistered(reader, standing.requests, sought, now)),
  ].toSorted(inOrder);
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

/** People whose name has a word starting with each word typed, or whose phone holds the digits
 * typed. When any part cannot be read there is no answer: a short list would look complete. */
export async function findPeople(
  actor: Pick<Actor, "id">,
  input: z.input<typeof findPeopleInputSchema>,
  reader?: FhirReader,
): Promise<FindPeopleOutcome> {
  const parsed = findPeopleInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return answerRead<FindPeopleOutcome>(actor, {
    action: "people.search",
    reader,
    assemble: async (fhir) => assemble(fhir, parsed.data),
    shows: (answer) =>
      answer.ok && answer.people.length > 0 ? { count: answer.people.length } : null,
  });
}
