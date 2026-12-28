import "server-only";

import type { z } from "zod";

import { fromPatient } from "@/domains/patients/server/patient-record";
import { canPlaceInputSchema } from "@/domains/scheduling/contract/grid-contracts";
import type { canPlaceOutcomeSchema } from "@/domains/scheduling/contract/grid-contracts";
import { appointmentAvailabilityInputSchema } from "@/domains/scheduling/contract/read-contracts";
import type { appointmentAvailabilityOutcomeSchema } from "@/domains/scheduling/contract/read-contracts";
import { clock, PRACTICE_ZONE, refused } from "@/domains/scheduling/server/calendar/grid-parts";
import { queryFor } from "@/domains/scheduling/server/calendar/openings-read";
import { openTimes } from "@/domains/scheduling/server/discovery";
import { allows, reservationFor } from "@/domains/scheduling/server/hours-rules";
import { DISPLAY_STEP } from "@/domains/scheduling/server/openings";
import {
  closedDates,
  hoursOf,
  readCalendar,
  readPractice,
  readVisits,
  visitsWith,
} from "@/domains/scheduling/server/practice";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { overlaps } from "@/platform/time/intervals";
import { dayEnd, dayStart, isoAt, MINUTE_MS, wallTime } from "@/platform/time/practice-clock";

import { readClashes, visitSpan } from "./reservation";
import { readVisit } from "./visit-history";

/* When a visit could be, asked before anything is chosen. Neither answer holds the time: the
   command checks everything again when it saves. */

type AvailabilityOutcome = z.output<typeof appointmentAvailabilityOutcomeSchema>;
type PlacementOutcome = z.output<typeof canPlaceOutcomeSchema>;

async function assembleAvailability(
  reader: FhirReader,
  {
    providerId,
    locationId,
    date,
    appointmentTypeId,
    appointmentId,
  }: z.output<typeof appointmentAvailabilityInputSchema>,
): Promise<AvailabilityOutcome> {
  const now = new Date();
  const [practice, moved] = await Promise.all([
    readPractice(reader),
    appointmentId === null ? null : readVisit(reader, appointmentId),
  ]);
  if (appointmentId !== null && moved === null) return refused("not_found");
  if (moved !== null) {
    if (moved.status !== "scheduled") return refused("illegal_transition");
    const patient = await reader.read("Patient", moved.patientId);
    if (patient === null) return refused("patient_not_found");
    if (fromPatient(patient).archivedAt !== null) return refused("patient_archived");
  }
  const typeId = appointmentTypeId ?? moved?.typeId;
  const type = practice.types.find(({ id }) => id === typeId);
  if (type?.active !== true) return refused("type_unavailable");
  const provider = practice.providers.find(({ id }) => id === providerId);
  if (provider?.active !== true) return refused("provider_unavailable");
  if (!provider.bookable) return refused("provider_not_bookable");
  if (!provider.typeIds.includes(type.id)) return refused("provider_not_eligible");
  const office = practice.offices.find(({ id }) => id === locationId);
  if (office?.active !== true) return refused("location_unavailable");

  const dates = { first: date, last: date };
  const [calendar, ofPatient] = await Promise.all([
    readCalendar(reader, practice, dates, visitsWith([providerId])),
    moved === null
      ? []
      : readVisits(
          reader,
          { from: dayStart(date), until: dayEnd(date) },
          { patient: `Patient/${moved.patientId}` },
        ),
  ]);
  // A visit moved without choosing a type keeps the timing it was booked under.
  const keeps = appointmentTypeId === null && moved !== null;
  const timing = keeps ? moved : type;
  const starts = (
    await openTimes(reader, [queryFor({ provider, office, type }, calendar, dates)], {
      step: DISPLAY_STEP,
      bookingInterval: practice.configuration.bookingInterval,
      now: now.getTime(),
      ...(moved === null ? {} : { moved }),
      ...(keeps ? { timing } : {}),
    })
  ).flat();
  const elsewhere = ofPatient.filter(({ id }) => id !== moved?.id).map((visit) => visitSpan(visit));
  const visitAt = (from: number) => ({ from, until: from + timing.durationMinutes * MINUTE_MS });
  return {
    ok: true,
    observedAt: now.toISOString(),
    date,
    timeZone: PRACTICE_ZONE,
    appointmentTypeId: type.id,
    expectedTypeVersion: String(type.version),
    durationMinutes: timing.durationMinutes,
    bufferBeforeMinutes: timing.bufferBeforeMinutes,
    bufferAfterMinutes: timing.bufferAfterMinutes,
    preservesBookedDuration: keeps,
    patientChecked: moved !== null,
    slots: starts
      .map((startsAt) => visitAt(startsAt))
      .filter((visit) => !elsewhere.some((span) => overlaps(span, visit)))
      .map(({ from, until }) => ({
        startsAt: isoAt(from),
        endsAt: isoAt(until),
        time: clock(from),
      })),
  };
}

/** One day's open starts at a provider and office. */
export async function readAvailability(
  actor: Pick<Actor, "id">,
  input: z.input<typeof appointmentAvailabilityInputSchema>,
  reader?: FhirReader,
): Promise<AvailabilityOutcome> {
  const parsed = appointmentAvailabilityInputSchema.safeParse(input);
  if (!parsed.success) return refused("invalid_command");
  const { appointmentId } = parsed.data;
  return answerRead<AvailabilityOutcome>(actor, {
    action: "schedule.open_times",
    reader,
    assemble: async (fhir) => assembleAvailability(fhir, parsed.data),
    // Which times suit the visit says when its patient is somewhere else.
    shows: (answer) =>
      answer.ok && appointmentId !== null ? { about: `Appointment/${appointmentId}` } : null,
  });
}

const [FIRST_YEAR, LAST_YEAR] = [
  Date.parse("2000-01-01T00:00:00Z"),
  Date.parse("9999-01-01T00:00:00Z"),
];

async function assemblePlacement(
  reader: FhirReader,
  { appointmentId, providerId, locationId, startsAt }: z.output<typeof canPlaceInputSchema>,
): Promise<PlacementOutcome> {
  const now = Date.now();
  const start = Date.parse(startsAt);
  if (start < FIRST_YEAR || start >= LAST_YEAR) return refused("invalid_command");
  const [practice, visit] = await Promise.all([
    readPractice(reader),
    readVisit(reader, appointmentId),
  ]);
  if (visit === null) return refused("not_found");
  if (visit.status !== "scheduled" || Date.parse(visit.startsAt) <= now) {
    return refused("illegal_transition");
  }
  const provider = practice.providers.find(({ id }) => id === providerId);
  const office = practice.offices.find(({ id }) => id === locationId);
  if (provider?.active !== true || office?.active !== true) return refused("not_found");

  const cannot = (
    refusal: Extract<PlacementOutcome, { placeable: false }>["refusal"],
    conflictId?: string,
  ): PlacementOutcome => ({
    ok: true,
    placeable: false,
    refusal,
    ...(conflictId === undefined ? {} : { conflictId }),
  });
  if (start <= now) return cannot("in_past");
  const { date } = wallTime(start);
  const reservation = reservationFor(start, visit);
  const calendar = await readCalendar(
    reader,
    practice,
    { first: date, last: date },
    visitsWith([providerId]),
  );
  if (closedDates(calendar, office.id).has(date)) return cannot("closed_day");
  if (!provider.bookable || !provider.typeIds.includes(visit.typeId)) {
    return cannot("type_not_offered");
  }
  if (!allows(hoursOf(provider, calendar), office.id, reservation)) return cannot("outside_hours");
  const { provider: clash } = await readClashes(reader, provider, {
    reservation,
    visit: { from: start, until: start + visit.durationMinutes * MINUTE_MS },
    patientId: null,
    movedId: visit.id,
  });
  if (clash !== null) return cannot("slot_booked", clash.id);
  return {
    ok: true,
    placeable: true,
    startsAt: isoAt(start),
    endsAt: isoAt(start + visit.durationMinutes * MINUTE_MS),
  };
}

/** Whether an appointment can land on one provider, office and start. */
export async function canPlaceAppointment(
  actor: Pick<Actor, "id">,
  input: z.input<typeof canPlaceInputSchema>,
  reader?: FhirReader,
): Promise<PlacementOutcome> {
  const parsed = canPlaceInputSchema.safeParse(input);
  if (!parsed.success) return refused("invalid_command");
  return answerRead<PlacementOutcome>(actor, {
    action: "schedule.placement",
    reader,
    assemble: async (fhir) => assemblePlacement(fhir, parsed.data),
    // It answers yes or no about a time, and names nobody.
    shows: () => null,
  });
}
