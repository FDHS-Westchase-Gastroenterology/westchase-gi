"use server";

import { z } from "zod";

import type { ClinicalOutcome } from "@/domains/clinical/contract";
import { executeClinicalOperation } from "@/domains/clinical/server/service";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { lineFor } from "@/domains/requests/server/home-line-for";
import { fetchWorkedRow } from "@/domains/requests/server/queue";
import type { WeekPatient } from "@/domains/scheduling/contract/appointment-card";
import { fetchStaffNameMap } from "@/domains/staff/server/staff-identity";
import { serviceClient } from "@/platform/database/service-client";
import { requireRole } from "@/platform/session/auth";

import type { FoundPerson, PatientSummary, PatientVisit } from "./contract";
import { findPeople, readPatient, searchPatients } from "./server/reads";

export type WeekPatientSearchOutcome =
  | { readonly ok: true; readonly patients: readonly WeekPatient[] }
  | { readonly ok: false };

export async function searchWeekPatients(query: string): Promise<WeekPatientSearchOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const outcome = await searchPatients(serviceClient(), session.id, {
    query,
    archived: false,
    limit: 8,
    after: null,
  });
  if (!outcome.ok) return { ok: false };
  return {
    ok: true,
    patients: outcome.patients.map((patient) => ({
      id: patient.id,
      name: patient.name,
      dateOfBirth: patient.dateOfBirth,
    })),
  };
}

export type SchedulePeopleOutcome =
  | {
      readonly ok: true;
      /** False on the portal's first day: no patient and no open request at all. */
      readonly anyone: boolean;
      readonly total: number;
      readonly people: readonly FoundPerson[];
    }
  | { readonly ok: false };

/** The Schedule's search (issue #356): patients and open requests by any
   word of the name or the digits of the phone. A POST, so the query stays
   out of addresses and logs; nothing here records it. An empty query only
   says whether anyone exists yet. */
export async function findSchedulePeople(query: string): Promise<SchedulePeopleOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const outcome = await findPeople(serviceClient(), session.id, { query, limit: 20 });
  if (!outcome.ok) return { ok: false };
  return { ok: true, anyone: outcome.anyone, total: outcome.total, people: outcome.people };
}

/** A clinical record as the patient record's Clinical and Documents tabs list it. */
export interface ScheduleClinicalItem {
  readonly id: string;
  readonly title: string;
  readonly serviceDate: string | null;
  readonly status: "draft" | "signed" | "entered_in_error";
}

/** One clinical list: its records, or why there are none to show. */
export type ScheduleClinicalList =
  | { readonly ok: true; readonly total: number; readonly items: readonly ScheduleClinicalItem[] }
  | { readonly ok: false; readonly forbidden: boolean };

export interface SchedulePatientRecord {
  readonly patient: PatientSummary;
  /** Every visit but the cancelled ones, latest first. */
  readonly visits: readonly PatientVisit[];
  /** The patient's latest linked request, as Home's line; null when none is linked. */
  readonly requestLine: HomeLine | null;
  readonly requestTotal: number;
  readonly notes: ScheduleClinicalList;
  readonly documents: ScheduleClinicalList;
}

export type SchedulePatientOutcome =
  | { readonly ok: true; readonly record: SchedulePatientRecord }
  | { readonly ok: false; readonly code: "not_found" | "unavailable" };

function clinicalList(outcome: ClinicalOutcome): ScheduleClinicalList {
  if (!outcome.ok) return { ok: false, forbidden: outcome.code === "forbidden" };
  if (!("records" in outcome)) return { ok: false, forbidden: false };
  return {
    ok: true,
    total: outcome.total,
    items: outcome.records.map((record) => ({
      id: record.id,
      title: record.title,
      serviceDate: record.serviceDate,
      status: record.status,
    })),
  };
}

/** The Schedule's patient record (issue #356): the patient, their visits,
   the latest request linked to them as the line Home's sheet reads, and
   their clinical notes and documents, read-only. The id may come from the
   address (`?patient=`), so anything that isn't one is no record. */
export async function readSchedulePatient(patientId: string): Promise<SchedulePatientOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  if (!z.uuid().safeParse(patientId).success) return { ok: false, code: "not_found" };
  const db = serviceClient();
  const clinical = async (kind: "note" | "document_reference"): Promise<ClinicalOutcome> => {
    try {
      return await executeClinicalOperation(db, session.id, {
        action: "list",
        patientId,
        query: "",
        status: null,
        kind,
        limit: 50,
        after: null,
      });
    } catch {
      return { ok: false, code: "unavailable" };
    }
  };
  try {
    const [read, notes, documents] = await Promise.all([
      readPatient(db, session.id, { patientId, historyBefore: null, linksAfter: null }),
      clinical("note"),
      clinical("document_reference"),
    ]);
    if (!read.ok)
      return { ok: false, code: read.code === "not_found" ? "not_found" : "unavailable" };
    const latest = read.requests.items.reduce<(typeof read.requests.items)[number] | null>(
      (best, link) => (best === null || link.receivedAt > best.receivedAt ? link : best),
      null,
    );
    const now = new Date();
    let requestLine: HomeLine | null = null;
    if (latest !== null) {
      const [row, names] = await Promise.all([
        fetchWorkedRow(db, latest.requestId, now),
        fetchStaffNameMap(db),
      ]);
      requestLine = row === null ? null : lineFor(row, now, names);
    }
    return {
      ok: true,
      record: {
        patient: read.patient,
        visits: read.appointments.items,
        requestLine,
        requestTotal: read.requests.total,
        notes: clinicalList(notes),
        documents: clinicalList(documents),
      },
    };
  } catch {
    return { ok: false, code: "unavailable" };
  }
}
