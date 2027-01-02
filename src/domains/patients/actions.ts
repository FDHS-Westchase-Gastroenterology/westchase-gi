"use server";

import { z } from "zod";

import type { WeekPatient } from "@/domains/scheduling/contract/appointment-card";
import { requireRole } from "@/platform/session/auth";

import type { FindPeopleOutcome, FoundPerson, PatientSearchOutcome } from "./contract";
import { findPeople, readSchedulePatientRecord, searchPatients } from "./server/reads";
import type {
  ScheduleClinicalList,
  SchedulePatientOutcome,
  SchedulePatientRecord,
} from "./server/reads";

export type { ScheduleClinicalList, SchedulePatientOutcome, SchedulePatientRecord };

type WeekPatientSearchOutcome =
  | { readonly ok: true; readonly patients: readonly WeekPatient[] }
  | Extract<PatientSearchOutcome, { ok: false }>;

export async function searchWeekPatients(query: string): Promise<WeekPatientSearchOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const outcome = await searchPatients(session, {
    query,
    archived: false,
    limit: 8,
    after: null,
  });
  if (!outcome.ok) return outcome;
  return {
    ok: true,
    patients: outcome.patients.map(({ id, name, dateOfBirth }) => ({ id, name, dateOfBirth })),
  };
}

export type SchedulePeopleOutcome =
  | {
      readonly ok: true;
      readonly anyone: boolean;
      readonly total: number;
      readonly people: readonly FoundPerson[];
    }
  | Extract<FindPeopleOutcome, { ok: false }>;

/** Schedule's people search: patients and open requests by name words or phone digits. */
export async function findSchedulePeople(query: string): Promise<SchedulePeopleOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const outcome = await findPeople(session, { query, limit: 20 });
  if (!outcome.ok) return outcome;
  return { ok: true, anyone: outcome.anyone, total: outcome.total, people: outcome.people };
}

/** Schedule's patient sheet: single-snapshot read of patient, visits, latest request, and clinical lists. */
export async function readSchedulePatient(patientId: string): Promise<SchedulePatientOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  if (!z.uuid().safeParse(patientId).success) return { ok: false, code: "not_found" };
  return readSchedulePatientRecord(session, patientId);
}
