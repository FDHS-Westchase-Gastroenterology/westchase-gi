import "server-only";

import { fromTask } from "@/domains/requests/server/request-task";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import { heldBy } from "@/domains/scheduling/server/discovery";
import { isReservation, spanOf } from "@/domains/scheduling/server/records/calendar-slots";
import { fromAppointment, HELD_STATUSES } from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { visitSpan } from "@/domains/scheduling/server/visits/reservation";
import type { Appointment, Slot, Stored, Task } from "@/platform/medplum/fhir";
import { SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { overlaps } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import { practiceDate } from "@/platform/time/week-calendar";

import type { Finding } from "./recovery-case";

/* Whether the calendar still says one thing. Every command keeps all of this true, so whatever is
   found here got past them: an import, somebody's own change to the server, or a fault. */

type Kind = "Appointment" | "Slot" | "Task";
const refOf = ({ resourceType, id }: { readonly resourceType: Kind; readonly id: string }) =>
  `${resourceType}/${id}`;

/** Reads each record the way every screen does, and keeps the ones that do not read. */
function readable<Resource extends Stored<Appointment | Task>, Record>(
  records: readonly Resource[],
  read: (record: Resource) => Record,
): { readonly whole: readonly Record[]; readonly broken: readonly Finding[] } {
  const whole: Record[] = [];
  const broken: Finding[] = [];
  for (const record of records) {
    try {
      whole.push(read(record));
    } catch {
      broken.push({ kind: "record_unreadable", about: [refOf(record)] });
    }
  }
  return { whole, broken };
}

const dayOf = ({ startsAt }: Visit) => practiceDate(startsAt);

/** The pairs among these visits whose time overlaps. */
function* clashes(
  visits: readonly Visit[],
  timeOf: (visit: Visit) => Span,
): Generator<readonly [Visit, Visit]> {
  const inOrder = visits
    .map((visit) => ({ visit, span: timeOf(visit) }))
    .toSorted((a, b) => a.span.from - b.span.from);
  for (const [place, { visit, span }] of inOrder.entries()) {
    for (const other of inOrder.slice(place + 1)) {
      // Everything after this one begins later still.
      if (other.span.from >= span.until) break;
      if (overlaps(span, other.span)) yield [visit, other.visit];
    }
  }
}

function overlapping(visits: readonly Visit[]): Finding[] {
  const found: Finding[] = [];
  for (const [ownerOf, timeOf] of [
    [(visit: Visit) => visit.providerId, heldBy],
    [(visit: Visit) => visit.patientId, visitSpan],
  ] as const) {
    for (const own of Map.groupBy(visits, ownerOf).values()) {
      for (const [visit, other] of clashes(own, timeOf)) {
        const about = [`Appointment/${visit.id}`, `Appointment/${other.id}`];
        found.push({ kind: "visits_overlap", about, day: dayOf(visit) });
      }
    }
  }
  return found;
}

const isHolding = (slot: Slot) => isReservation(slot) && slot.status !== "free";
const startOf = (slot: Stored<Slot>) => Date.parse(slot.start);

/** Visits without exactly their own time, and time that no visit has. */
async function unheld(
  reader: FhirReader,
  visits: readonly Visit[],
  since: number,
): Promise<Finding[]> {
  const [{ matches: later }, named] = await Promise.all([
    reader.all("Slot", {
      "service-category": ["preparation", "visit", "office"]
        .map((use) => token(SYSTEM.slotUse, use))
        .join(","),
      start: `ge${new Date(since).toISOString()}`,
    }),
    reader.many(
      "Slot",
      visits.flatMap(({ slotIds }) => slotIds),
    ),
  ]);
  const slots = new Map([...later, ...named].map((slot) => [slot.id, slot] as const));
  const taken = new Set(visits.flatMap(({ slotIds }) => slotIds));
  const found = visits.flatMap((visit): Finding[] => {
    const own = visit.slotIds.flatMap((id) => slots.get(id) ?? []);
    const { from, until } = heldBy(visit);
    const isWhole =
      own.length === visit.slotIds.length &&
      own.length > 0 &&
      own.every((slot) => isHolding(slot)) &&
      Math.min(...own.map((slot) => spanOf(slot).from)) === from &&
      Math.max(...own.map((slot) => spanOf(slot).until)) === until;
    const about = [`Appointment/${visit.id}`];
    return isWhole ? [] : [{ kind: "visit_time_unheld", about, day: dayOf(visit) }];
  });

  // A visit from before the window may have its last minutes in it.
  const loose = [...slots.values()].filter((slot) => startOf(slot) >= since && !taken.has(slot.id));
  if (loose.length === 0) return found;
  const { matches } = await reader.all("Appointment", {
    slot: loose.map(refOf).join(","),
    status: HELD_STATUSES,
  });
  const elsewhere = new Set(matches.flatMap(({ slot = [] }) => slot.map((one) => one.reference)));
  for (const slot of loose) {
    if (!elsewhere.has(refOf(slot))) {
      const day = practiceDate(slot.start);
      found.push({ kind: "visit_time_unheld", about: [refOf(slot)], day });
    }
  }
  return found;
}

/** Whether a request stands where the visit booked from it says it does. */
const agrees = (visit: Visit, request: StoredRequest | undefined) =>
  request?.work.state === "booked" &&
  request.appointmentId === visit.id &&
  request.work.appointmentAt !== null &&
  Date.parse(request.work.appointmentAt) === Date.parse(visit.startsAt);

function disagreeing(
  visits: readonly Visit[],
  requests: ReadonlyMap<string, StoredRequest>,
): Finding[] {
  const found: Finding[] = [];
  for (const visit of visits) {
    const { id, requestId, requestManaged } = visit;
    if (requestManaged && requestId !== null && !agrees(visit, requests.get(requestId))) {
      const about = [`Appointment/${id}`, `Task/${requestId}`];
      found.push({ kind: "request_link_broken", about, day: dayOf(visit) });
    }
  }
  return found;
}

/**
 * Checks every visit that holds time from `since` on, the time it holds and the request it came
 * from, and whichever older records are `named` because a case about them is open.
 */
export async function checkCalendar(
  reader: FhirReader,
  { since, named }: { readonly since: number; readonly named: readonly string[] },
): Promise<readonly Finding[]> {
  const idsOf = (type: Kind) =>
    named.flatMap((reference) => {
      const [ofType, id] = reference.split("/");
      return ofType === type ? [id] : [];
    });
  const [{ matches: upcoming }, earlier] = await Promise.all([
    reader.all("Appointment", {
      status: HELD_STATUSES,
      date: `ge${new Date(since).toISOString()}`,
    }),
    reader.many("Appointment", idsOf("Appointment")),
  ]);
  const held = new Set(HELD_STATUSES.split(","));
  const records = new Map(
    [...upcoming, ...earlier.filter(({ status }) => held.has(status))].map(
      (record) => [record.id, record] as const,
    ),
  );
  const visits = readable([...records.values()], fromAppointment);
  const requestIds = new Set([
    ...idsOf("Task"),
    ...visits.whole.flatMap(({ requestId }) => requestId ?? []),
  ]);
  const requests = readable(await reader.many("Task", [...requestIds]), fromTask);
  return [
    ...visits.broken,
    ...requests.broken,
    ...overlapping(visits.whole),
    ...(await unheld(reader, visits.whole, since)),
    ...disagreeing(visits.whole, new Map(requests.whole.map((one) => [one.id, one] as const))),
  ];
}
