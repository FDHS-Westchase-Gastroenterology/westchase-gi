import "server-only";

import { fromPatient } from "@/domains/patients/server/patient-record";
import { heldBy } from "@/domains/scheduling/server/discovery";
import { allows, reservationFor } from "@/domains/scheduling/server/hours-rules";
import type { Timing } from "@/domains/scheduling/server/model";
import {
  closedDates,
  hoursOf,
  readChanges,
  readVisits,
  visitsWith,
} from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import { spanOf } from "@/domains/scheduling/server/records/calendar-slots";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { MedplumFailure } from "@/platform/medplum/failure";
import { SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { overlaps } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import { dayEnd, dayStart, wallTime } from "@/platform/time/practice-clock";

import type { Target } from "./target";
import { outdated, refuse } from "./visit-command";
import type { Refusal, VisitCommand } from "./visit-command";

/* Whether a visit may take its time. Everything is read again and decided under the practice
   revision, so of two visits that want the same time only one is ever saved. */

export const visitSpan = (visit: Pick<Visit, "endsAt" | "startsAt">): Span => ({
  from: Date.parse(visit.startsAt),
  until: Date.parse(visit.endsAt),
});

/** The end of the last day a date can name. */
const LAST_INSTANT = Date.parse("9999-12-31T23:59:59.999Z");

/** Booking and moving follow today's settings; Undo puts back what was once allowed. */
type Placing = Extract<VisitCommand, { kind: "book" | "reschedule" }>;

/** The timing a visit gets: its type's as staff saw it, or the one it was booked under. */
function timingOf(
  { types }: Practice,
  target: Target,
  { appointmentTypeId, expectedTypeVersion }: Placing,
): Refusal | Timing {
  const type = types.find(({ id }) => id === target.typeId);
  if (type?.active !== true) return refuse("type_unavailable");
  if (appointmentTypeId === null) return target;
  if (String(type.version) !== expectedTypeVersion) return outdated("type_changed", type.version);
  return type;
}

async function patientRefusal(
  reader: FhirReader,
  patientId: string,
  placing: Placing | null,
): Promise<Refusal | null> {
  const patient = await reader.read("Patient", patientId);
  if (patient === null) return refuse("patient_not_found");
  return placing !== null && fromPatient(patient).archivedAt !== null
    ? refuse("patient_archived")
    : null;
}

/** The visits a reservation cannot be held beside. */
export interface Clashes {
  /** Another of the provider's visits, at any office, the earliest first. */
  readonly provider: Visit | null;
  /** Another visit of the same patient, with any provider at any office. */
  readonly patient: Visit | null;
}

/** Looks for other visits that hold the time a visit wants. */
export async function readClashes(
  reader: FhirReader,
  { calendar, id: providerId }: Provider,
  {
    reservation,
    visit,
    patientId,
    movedId,
  }: {
    readonly reservation: Span;
    readonly visit: Span;
    /** Null when it is not known whom the time is for. */
    readonly patientId: string | null;
    /** The visit being moved, whose own time counts as free. */
    readonly movedId: string | null;
  },
): Promise<Clashes> {
  const [ofProvider, ofPatient, { matches: slots }] = await Promise.all([
    readVisits(reader, reservation, visitsWith([providerId])),
    patientId === null ? [] : readVisits(reader, visit, { patient: `Patient/${patientId}` }),
    reader.all("Slot", {
      schedule: `Schedule/${calendar.id}`,
      "service-category": ["preparation", "visit"].map((use) => token(SYSTEM.slotUse, use)).join(),
      start: `lt${new Date(reservation.until).toISOString()}`,
      end: `gt${new Date(reservation.from).toISOString()}`,
    }),
  ]);
  const others = ofProvider.filter(({ id }) => id !== movedId);
  const provider = others.find((other) => overlaps(heldBy(other), reservation)) ?? null;
  const moved = ofProvider.find(({ id }) => id === movedId)?.slotIds ?? [];
  const held = slots.some(
    (slot) => !moved.includes(slot.id) && overlaps(spanOf(slot), reservation),
  );
  // Time held on the calendar by no visit, or the reverse, is broken data and never a free hour.
  if (held !== (provider !== null)) throw new MedplumFailure("integrity");
  const patient =
    ofPatient.find((other) => other.id !== movedId && overlaps(visitSpan(other), visit)) ?? null;
  return { provider, patient };
}

export interface Reservation {
  readonly timing: Timing;
  readonly startsAt: number;
}

/**
 * Checks everything a visit needs before it can hold its time: people and places in use, a type
 * its provider offers, open hours, and nobody else there.
 */
export async function reserve(
  { reader, practice }: { readonly reader: FhirReader; readonly practice: Practice },
  target: Target,
  { placing, movedId }: { readonly placing: Placing | null; readonly movedId: string | null },
): Promise<Refusal | Reservation> {
  const provider = practice.providers.find(({ id }) => id === target.providerId);
  if (provider?.active !== true) return refuse("provider_unavailable");
  const office = practice.offices.find(({ id }) => id === target.officeId);
  if (office?.active !== true) return refuse("location_unavailable");
  const refusal = await patientRefusal(reader, target.patientId, placing);
  if (refusal !== null) return refusal;
  const timing = placing === null ? target : timingOf(practice, target, placing);
  if ("refuse" in timing) return timing;
  if (placing !== null) {
    if (!provider.bookable) return refuse("provider_not_bookable");
    if (!provider.typeIds.includes(target.typeId)) return refuse("provider_not_eligible");
  }

  const startsAt = Date.parse(target.startsAt);
  const reservation = reservationFor(startsAt, timing);
  if (reservation.until > LAST_INSTANT) return refuse("invalid_command");
  const { date } = wallTime(startsAt);
  const changes = await readChanges(reader, practice, {
    from: Math.min(dayStart(date), reservation.from),
    until: Math.max(dayEnd(date), reservation.until),
  });
  if (placing !== null && closedDates(changes, office.id).has(date)) {
    return refuse("location_closed");
  }
  if (!allows(hoursOf(provider, changes), office.id, reservation)) {
    return refuse("time_unavailable");
  }

  const visit = reservationFor(startsAt, {
    ...timing,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
  });
  const clashes = await readClashes(reader, provider, {
    reservation,
    visit,
    patientId: target.patientId,
    movedId,
  });
  if (clashes.provider !== null) return refuse("provider_conflict");
  if (clashes.patient !== null) return refuse("patient_conflict");
  return { timing, startsAt };
}
