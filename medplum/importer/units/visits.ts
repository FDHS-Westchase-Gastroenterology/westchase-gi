import { z } from "zod";

import { VISIT_COMMANDS } from "@/domains/scheduling/contract/read-contracts";
import { readPractice } from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import { reservationSlots } from "@/domains/scheduling/server/records/calendar-slots";
import type { VisitRecord } from "@/domains/scheduling/server/records/visit-record";
import { toAppointment } from "@/domains/scheduling/server/records/visit-record";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { Appointment, Stored } from "@/platform/medplum/fhir";
import type { Transaction } from "@/platform/medplum/transaction";

import { legacyId } from "../crosswalk";
import type { Crosswalk } from "../crosswalk";
import type { Move, Unit } from "../engine";
import { inGenerations } from "../generations";
import { TABLES } from "../schema";
import type { Row } from "../schema";

/* Visits, every version of them, past and cancelled ones too. Only the last version holds time on
   the calendars. */

const commandSchema = z.enum(VISIT_COMMANDS);
/** The parts of a visit that a change kept, whatever else its row had then. */
export const visitRowSchema = z.object(TABLES.appointments.shape).pick({
  patient_id: true,
  provider_id: true,
  location_id: true,
  appointment_type_id: true,
  source_request_id: true,
  starts_at: true,
  ends_at: true,
  duration_minutes: true,
  buffer_before_minutes: true,
  buffer_after_minutes: true,
  status: true,
  reason: true,
  request_workflow_managed: true,
  created_at: true,
});
type VisitRow = z.output<typeof visitRowSchema>;

/** A visit as one of its rows describes it, under the ids it has now. */
export const toVisit = (
  row: VisitRow,
  version: number,
  ids: Crosswalk,
): Omit<VisitRecord, "change"> => ({
  patientId: ids.get("Patient", row.patient_id),
  providerId: ids.get("Practitioner", row.provider_id),
  officeId: ids.get("Location", row.location_id),
  typeId: row.appointment_type_id,
  requestId: ids.find("Task", row.source_request_id),
  requestManaged: row.request_workflow_managed,
  status: row.status,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  durationMinutes: row.duration_minutes,
  bufferBeforeMinutes: row.buffer_before_minutes,
  bufferAfterMinutes: row.buffer_after_minutes,
  reason: row.reason,
  version,
  createdAt: row.created_at,
});

/** The office's own record of a visit type. */
export function serviceFor(
  { types }: Practice,
  { typeId, officeId }: Pick<VisitRecord, "officeId" | "typeId">,
): string {
  const service = types.find(({ id }) => id === typeId)?.services.get(officeId);
  if (service === undefined) throw new MedplumFailure("integrity");
  return service.id;
}

/** Puts the time a visit takes on the calendars. */
function hold(tx: Transaction, practice: Practice, visit: VisitRecord): readonly string[] {
  if (visit.status === "cancelled") return [];
  const provider = practice.providers.find(({ id }) => id === visit.providerId);
  const office = practice.offices.find(({ id }) => id === visit.officeId);
  if (provider === undefined || office === undefined) throw new MedplumFailure("integrity");
  return reservationSlots(provider, office, Date.parse(visit.startsAt), visit).map((slot) =>
    tx.create({ ...slot, id: undefined }),
  );
}

const toRecord = (
  change: Row<"scheduling_changes">,
  row: VisitRow,
  { ids, people }: Move,
): VisitRecord => ({
  ...toVisit(row, change.version, ids),
  change: {
    id: change.id,
    command: commandSchema.parse(change.command),
    at: change.occurred_at,
    by: people.author(change.actor_id, change.actor_email),
    undoes: change.compensates_change_id,
    requestVersion: change.request_after_version,
  },
});

export const visits: Unit = {
  name: "visits",
  steps: async (move) => {
    const { source, reader, ids } = move;
    const rows = source.rows("appointments");
    if (rows.length === 0) return [];
    const practice = await readPractice(reader);
    const changes = Map.groupBy(
      source
        .rows("scheduling_changes")
        .filter(({ entity }) => entity === "appointment")
        .toSorted((a, b) => a.version - b.version),
      (change) => change.entity_id,
    );

    const lineages = rows.map((now) => {
      const own = changes.get(now.id) ?? [];
      const versions = own.map((change) =>
        toRecord(change, visitRowSchema.parse(change.after_record), move),
      );
      const last = own.at(-1);
      if (last === undefined) throw new MedplumFailure("integrity");
      const current = toRecord(last, now, move);
      // Taking a visit off its request changed the visit without being a change of its own.
      const written =
        versions.at(-1)?.requestId === current.requestId
          ? [...versions.slice(0, -1), current]
          : [...versions, current];
      const write = (tx: Transaction, visit: VisitRecord, before?: Stored<Appointment>) => {
        const slotIds = visit === current ? hold(tx, practice, visit) : [];
        return toAppointment(visit, { serviceId: serviceFor(practice, visit), slotIds }, before);
      };
      const [begun, ...later] = written;
      return {
        formerId: now.id,
        first: (tx: Transaction) =>
          tx.create({ ...write(tx, begun), identifier: [legacyId(now.id)], id: undefined }),
        later: later.map((visit) => (tx: Transaction, before: Stored<Appointment>) => {
          tx.update(before, write(tx, visit, before));
        }),
      };
    });
    return inGenerations<Appointment>("Appointment", lineages, {
      read: async (wanted) => reader.many("Appointment", wanted),
      ids,
      size: 40,
    });
  },
};
