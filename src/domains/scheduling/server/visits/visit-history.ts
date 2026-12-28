import "server-only";

import { fromAppointment } from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import type { FhirReader } from "@/platform/medplum/search";
import { MINUTE_MS } from "@/platform/time/practice-clock";

/** One visit as it is now, or null when there is none with this id. */
export async function readVisit(reader: FhirReader, id: string): Promise<Visit | null> {
  const appointment = await reader.read("Appointment", id);
  return appointment === null ? null : fromAppointment(appointment);
}

/**
 * What each command on a visit left, newest first. Taking the visit off its request rewrites the
 * record without being a change to the visit, so the first record of each version is the change.
 */
export async function readVisitChanges(reader: FhirReader, id: string): Promise<readonly Visit[]> {
  const records = await reader.history("Appointment", id);
  const changes = new Map<number, Visit>();
  for (const record of records) {
    const visit = fromAppointment(record);
    changes.set(visit.version, visit);
  }
  return [...changes.values()].toSorted((a, b) => b.version - a.version);
}

const UNDO_MS = 15 * MINUTE_MS;

/** Until when the last change can be taken back; null when it cannot. An undo is final. */
export function undoUntil({ change }: Pick<Visit, "change">, now: number): number | null {
  const until = Date.parse(change.at) + UNDO_MS;
  return change.command === "undo" || now > until ? null : until;
}
