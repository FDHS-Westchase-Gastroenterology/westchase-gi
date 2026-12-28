import "server-only";

import type { z } from "zod";

import {
  clinicalListInputSchema,
  clinicalReadInputSchema,
  clinicalSignersInputSchema,
} from "@/domains/clinical/contract";
import type {
  ClinicalListOutcome,
  clinicalRecordSchema,
  ClinicalReadOutcome,
  clinicalRevisionSchema,
  ClinicalSignersOutcome,
  ClinicalSummary,
} from "@/domains/clinical/contract";
import { authorEmail, personIn, readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { MedplumFailure } from "@/platform/medplum/failure";
import { stringIn } from "@/platform/medplum/fhir";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { readMember, readMembers } from "@/platform/session/member";
import type { Member } from "@/platform/session/member";

import { fromDocument } from "./clinical-record";
import type { StoredClinicalRecord } from "./clinical-record";
import { maySign, readSignerGrants } from "./signers";
import type { SignerGrant } from "./signers";

type Reader = Pick<Actor, "id">;
type RecordView = z.output<typeof clinicalRecordSchema>;

const HISTORY_PAGE = 20;

/** Clinical records may be closed to someone who may read everything else about a patient. */
const isClosed = (error: unknown) => error instanceof MedplumFailure && error.kind === "refused";

function toSummary(record: StoredClinicalRecord, staff: StaffDirectory): ClinicalSummary {
  const { amends, author, change, content, signature } = record;
  return {
    id: record.id,
    patientId: record.patientId,
    appointmentId: record.appointmentId,
    kind: content.kind,
    title: content.title,
    serviceDate: content.serviceDate,
    status: record.status,
    amendsId: amends?.id ?? null,
    amendsVersion: amends === null ? null : String(amends.version),
    version: String(record.version),
    author: personIn(staff, author),
    signature: signature === null ? null : { ...personIn(staff, signature.by), at: signature.at },
    createdAt: record.createdAt,
    updatedAt: change.at,
    updatedBy: personIn(staff, change.by).id,
  };
}

function toView(record: StoredClinicalRecord, staff: StaffDirectory): RecordView {
  const { content, errorReason } = record;
  const summary = toSummary(record, staff);
  if (content.kind === "note") {
    return { ...summary, kind: "note", noteText: content.noteText, document: null, errorReason };
  }
  return {
    ...summary,
    kind: "document_reference",
    noteText: null,
    document: {
      source: content.documentSource,
      reference: content.documentReference,
      sha256: content.documentSha256,
    },
    errorReason,
  };
}

/* A patient's records. */

interface Place {
  readonly createdAt: string;
  readonly id: string;
}

/** Newest first; records made at the same moment in the order of their ids. */
function inListOrder(a: Place, b: Place): number {
  const apart = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  if (apart !== 0) return apart;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

async function assembleList(
  reader: FhirReader,
  actor: Reader,
  { patientId, query, status, kind, limit, after }: z.output<typeof clinicalListInputSchema>,
): Promise<ClinicalListOutcome> {
  const [patient, documents, staff, canSign] = await Promise.all([
    reader.read("Patient", patientId),
    reader.all("DocumentReference", { patient: `Patient/${patientId}` }),
    readStaffDirectory(reader),
    maySign(reader, actor.id),
  ]);
  if (patient === null) return { ok: false, code: "patient_not_found" };
  const matching = documents.matches
    .map((document) => fromDocument(document))
    .filter(
      (record) =>
        (status === null || record.status === status) &&
        (kind === null || record.content.kind === kind) &&
        record.content.title.toLowerCase().includes(query.toLowerCase()),
    )
    .toSorted(inListOrder);
  const rest =
    after === null ? matching : matching.filter((record) => inListOrder(record, after) > 0);
  const page = rest.slice(0, limit);
  const last = page.at(-1);
  return {
    ok: true,
    patientId,
    canSign,
    total: matching.length,
    records: page.map((record) => toSummary(record, staff)),
    next:
      last === undefined || rest.length <= limit
        ? null
        : { createdAt: last.createdAt, id: last.id },
  };
}

/** What a patient's records are, without a word of what the notes say. */
export async function listClinicalRecords(
  actor: Reader,
  input: z.input<typeof clinicalListInputSchema>,
  reader?: FhirReader,
): Promise<ClinicalListOutcome> {
  const parsed = clinicalListInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_query" };
  return answerRead<ClinicalListOutcome>(actor, {
    action: "clinical.list",
    reader,
    assemble: async (fhir) => {
      try {
        return await assembleList(fhir, actor, parsed.data);
      } catch (error) {
        if (!isClosed(error)) throw error;
        return { ok: false, code: "forbidden" };
      }
    },
    shows: (answer) =>
      answer.ok ? { about: `Patient/${answer.patientId}`, count: answer.records.length } : null,
  });
}

/* One record. */

function toRevision(
  after: StoredClinicalRecord,
  before: StoredClinicalRecord | undefined,
  staff: StaffDirectory,
): z.output<typeof clinicalRevisionSchema> {
  const { command, by, at } = after.change;
  const id = stringIn(after.resource, "change");
  if (id === null) throw new MedplumFailure("integrity");
  return {
    id,
    recordId: after.id,
    version: String(after.version),
    command,
    before: before === undefined ? null : toView(before, staff),
    after: toView(after, staff),
    actor: personIn(staff, by),
    occurredAt: at,
  };
}

async function assembleRecord(
  reader: FhirReader,
  actor: Reader,
  { recordId, beforeVersion }: z.output<typeof clinicalReadInputSchema>,
): Promise<ClinicalReadOutcome> {
  const document = await reader.read("DocumentReference", recordId);
  if (document === null) return { ok: false, code: "not_found" };
  const [history, staff, canSign] = await Promise.all([
    reader.history("DocumentReference", recordId),
    readStaffDirectory(reader),
    maySign(reader, actor.id),
  ]);
  const versions = history.map((version) => fromDocument(version));
  const seen =
    beforeVersion === null
      ? -1
      : versions.findIndex(({ version }) => String(version) === beforeVersion);
  if (beforeVersion !== null && seen < 0) return { ok: false, code: "invalid_query" };
  const start = seen + 1;
  const page = versions.slice(start, start + HISTORY_PAGE);
  const more = versions.length > start + page.length;
  return {
    ok: true,
    record: toView(fromDocument(document), staff),
    canSign,
    history: {
      items: page.map((version, index) =>
        toRevision(version, versions.at(start + index + 1), staff),
      ),
      total: versions.length,
      nextVersion: more ? (page.at(-1)?.version.toString() ?? null) : null,
    },
  };
}

/** One record with everything it says and a page of its history, newest first. */
export async function readClinicalRecord(
  actor: Reader,
  input: z.input<typeof clinicalReadInputSchema>,
  reader?: FhirReader,
): Promise<ClinicalReadOutcome> {
  const parsed = clinicalReadInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_query" };
  return answerRead<ClinicalReadOutcome>(actor, {
    action: "clinical.read",
    reader,
    assemble: async (fhir) => assembleRecord(fhir, actor, parsed.data),
    shows: (answer) => (answer.ok ? { about: `DocumentReference/${answer.record.id}` } : null),
  });
}

/* Who may sign. */

const toSigner = (member: Member, grant: SignerGrant | undefined, staff: StaffDirectory) => ({
  userId: member.id,
  email: authorEmail(staff, { id: member.id }),
  displayName: member.displayName === "" ? null : member.displayName,
  role: member.role,
  active: member.active,
  onboardedAt: member.onboardedAt,
  enabled: grant?.enabled ?? false,
  version: String(grant?.version ?? 0),
  configuredBy: grant === undefined ? null : personIn(staff, grant.configuredBy).id,
  configuredAt: grant?.configuredAt ?? null,
});

/** Everyone on the staff and whether they may sign, for an administrator. */
export async function listClinicalSigners(
  actor: Reader,
  input: z.input<typeof clinicalSignersInputSchema>,
  reader?: FhirReader,
): Promise<ClinicalSignersOutcome> {
  const parsed = clinicalSignersInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_query" };
  const { afterUserId, limit } = parsed.data;
  return answerRead<ClinicalSignersOutcome>(actor, {
    action: "clinical.signers",
    reader,
    assemble: async (fhir) => {
      const asker = await readMember(fhir, actor.id);
      if (asker?.active !== true) return { ok: false, code: "unauthorized" };
      if (asker.role !== "admin") return { ok: false, code: "forbidden" };
      const [members, grants, staff] = await Promise.all([
        readMembers(fhir),
        readSignerGrants(fhir),
        readStaffDirectory(fhir),
      ]);
      const granted = new Map(grants.map((grant) => [grant.userId, grant]));
      const rest = members
        .toSorted((a, b) => (a.id < b.id ? -1 : 1))
        .filter(({ id }) => afterUserId === null || id > afterUserId);
      const page = rest.slice(0, limit);
      return {
        ok: true,
        total: members.length,
        signers: page.map((member) => toSigner(member, granted.get(member.id), staff)),
        nextUserId: rest.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    },
    // Who may sign says nothing of any patient.
    shows: () => null,
  });
}
