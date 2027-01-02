import "server-only";

import type { CaseKind } from "@/domains/activity/contract/recovery";
import { fromTask } from "@/domains/requests/server/request-task";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import { heldBy } from "@/domains/scheduling/server/discovery";
import { isReservation, spanOf } from "@/domains/scheduling/server/records/calendar-slots";
import { fromAppointment, HELD_STATUSES } from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { visitSpan } from "@/domains/scheduling/server/visits/reservation";
import { identifierIn, stringIn } from "@/platform/medplum/fhir";
import type {
  Appointment,
  Basic,
  Patient,
  Resource,
  Slot,
  Stored,
  Task,
} from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { fromReceipt } from "@/platform/medplum/receipt";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { overlaps } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import { practiceDate } from "@/platform/time/week-calendar";

/* Calendar consistency and audit/receipt evidence checks for the reconciliation job. */

export interface Finding {
  readonly kind: CaseKind;
  readonly about: readonly string[];
  readonly day?: string | null;
  readonly change?: { readonly handle: string; readonly family: string; readonly from: string };
}

const refOf = ({ resourceType, id }: Stored<Resource>) => `${resourceType}/${id}`;

/* Calendar checks. */

type CalendarKind = "Appointment" | "Slot" | "Task";

function readable<ResourceType extends Stored<Appointment | Task>, Record>(
  records: readonly ResourceType[],
  read: (record: ResourceType) => Record,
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

function* clashes(
  visits: readonly Visit[],
  timeOf: (visit: Visit) => Span,
): Generator<readonly [Visit, Visit]> {
  const inOrder = visits
    .map((visit) => ({ visit, span: timeOf(visit) }))
    .toSorted((a, b) => a.span.from - b.span.from);
  for (const [place, { visit, span }] of inOrder.entries()) {
    for (const other of inOrder.slice(place + 1)) {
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
        found.push({
          kind: "visits_overlap",
          about: [`Appointment/${visit.id}`, `Appointment/${other.id}`],
          day: dayOf(visit),
        });
      }
    }
  }
  return found;
}

const isHolding = (slot: Slot) => isReservation(slot) && slot.status !== "free";
const startOf = (slot: Stored<Slot>) => Date.parse(slot.start);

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
    return isWhole
      ? []
      : [{ kind: "visit_time_unheld", about: [`Appointment/${visit.id}`], day: dayOf(visit) }];
  });

  const loose = [...slots.values()].filter((slot) => startOf(slot) >= since && !taken.has(slot.id));
  if (loose.length === 0) return found;
  const { matches } = await reader.all("Appointment", {
    slot: loose.map(refOf).join(","),
    status: HELD_STATUSES,
  });
  const elsewhere = new Set(matches.flatMap(({ slot = [] }) => slot.map((one) => one.reference)));
  for (const slot of loose) {
    if (!elsewhere.has(refOf(slot))) {
      found.push({
        kind: "visit_time_unheld",
        about: [refOf(slot)],
        day: practiceDate(slot.start),
      });
    }
  }
  return found;
}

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
      found.push({
        kind: "request_link_broken",
        about: [`Appointment/${id}`, `Task/${requestId}`],
        day: dayOf(visit),
      });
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
  const idsOf = (type: CalendarKind) =>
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

/* Audit and receipt evidence checks. */

const BATCH = 400;

const withIdentifiers = async (reader: FhirReader, system: string, values: readonly string[]) =>
  reader.batched(
    "Basic",
    values.map((value) => token(system, value)),
    "identifier",
    {},
    BATCH,
  );

function duplicates(receipts: readonly Stored<Basic>[]): Finding[] {
  const byKey = Map.groupBy(
    receipts,
    (one) => identifierIn(one.identifier, IDENTIFIER.receipt) ?? one.id,
  );
  return [...byKey.values()]
    .filter((same) => same.length > 1)
    .map((same) => ({ kind: "duplicate_receipt", about: same.map(refOf) }));
}

function changedBy(receipt: Stored<Basic>): readonly string[] {
  try {
    return fromReceipt(receipt)
      .effects.map(({ reference }) => reference)
      .filter((reference) => /^(?:Appointment|Patient|Task)\//u.test(reference))
      .slice(0, 3);
  } catch {
    return [];
  }
}

/** Checks the proof of everything that was changed from `since` on. */
export async function checkEvidence(reader: FhirReader, since: Date): Promise<readonly Finding[]> {
  const _lastUpdated = `ge${since.toISOString()}`;
  const [receipts, ...changed] = await Promise.all([
    reader.all("Basic", { code: token(SYSTEM.record, RECORD.receipt), _lastUpdated }),
    reader.all("Appointment", { _lastUpdated }),
    reader.all("Patient", { _lastUpdated }),
    reader.all("Task", { _lastUpdated }),
  ]);
  const keys = receipts.matches.flatMap(
    (one) => identifierIn(one.identifier, IDENTIFIER.receipt) ?? [],
  );
  const known = new Set(
    receipts.matches.flatMap((one) => identifierIn(one.identifier, IDENTIFIER.change) ?? []),
  );
  const marked = changed
    .flatMap(({ matches }): readonly Stored<Appointment | Patient | Task>[] => matches)
    .map((record) => ({ record, change: stringIn(record, "change") }));
  const unknown = marked.flatMap(({ change }) =>
    change === null || known.has(change) ? [] : [change],
  );

  const [sameKeys, earlier, events] = await Promise.all([
    withIdentifiers(reader, IDENTIFIER.receipt, keys),
    withIdentifiers(reader, IDENTIFIER.change, unknown),
    reader.batched(
      "AuditEvent",
      receipts.matches.map(refOf),
      "entity",
      { type: token(SYSTEM.audit, "business") },
      BATCH,
    ),
  ]);
  for (const receipt of earlier) {
    known.add(identifierIn(receipt.identifier, IDENTIFIER.change) ?? "");
  }
  const witnessed = new Set(
    events.flatMap(({ entity = [] }) => entity.map(({ what }) => what?.reference)),
  );
  return [
    ...duplicates(sameKeys),
    ...receipts.matches
      .filter((receipt) => !witnessed.has(refOf(receipt)))
      .map((receipt): Finding => ({
        kind: "missing_evidence",
        about: [refOf(receipt), ...changedBy(receipt)],
      })),
    ...marked
      .filter(({ change }) => change === null || !known.has(change))
      .map(({ record }): Finding => ({ kind: "missing_evidence", about: [refOf(record)] })),
  ];
}
