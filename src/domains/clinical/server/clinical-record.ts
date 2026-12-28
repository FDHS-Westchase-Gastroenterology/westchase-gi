import "server-only";

import { z } from "zod";

import {
  CLINICAL_CHANGES,
  clinicalContentSchema,
  clinicalStatusSchema,
} from "@/domains/clinical/contract";
import type { ClinicalContent } from "@/domains/clinical/contract";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  codeable,
  codeIn,
  codeOf,
  extCode,
  extensionOf,
  extGroup,
  extInstant,
  extInteger,
  extString,
  idFrom,
  instantIn,
  integerIn,
  otherExtensions,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { DocumentReference, Stored } from "@/platform/medplum/fhir";
import { extensionUrl, SYSTEM } from "@/platform/medplum/names";
import { authorIn, authorRef } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";

/* A clinical note, or a pointer to a document kept elsewhere, as a `DocumentReference`. A note's
   words are its attachment. A document has no attachment to open: only where it is kept, the name
   it has there and the digest that came with it. Every version says which command made it, by whom
   and when, so the server's own history is the record's history. */

export interface ClinicalChange {
  readonly command: (typeof CLINICAL_CHANGES)[number];
  readonly by: Author;
  readonly at: string;
}

export interface ClinicalRecord {
  readonly patientId: string;
  readonly appointmentId: string | null;
  readonly content: ClinicalContent;
  readonly status: z.output<typeof clinicalStatusSchema>;
  /** The signed record this one amends, and the version its author amended. */
  readonly amends: { readonly id: string; readonly version: number } | null;
  readonly version: number;
  readonly author: Author;
  readonly signature: { readonly by: Author; readonly at: string } | null;
  readonly errorReason: string | null;
  readonly createdAt: string;
  /** What made this version. */
  readonly change: ClinicalChange;
}

export interface StoredClinicalRecord extends ClinicalRecord {
  readonly id: string;
  readonly resource: Stored<DocumentReference>;
}

const OWN = [
  "record-version",
  "record-change",
  "signed-at",
  "error-reason",
  "document-sha256",
] as const;

const NOTE_TYPE = "text/plain; charset=utf-8";

const DOC_STATUS = {
  draft: "preliminary",
  signed: "final",
  entered_in_error: "entered-in-error",
} as const satisfies Record<ClinicalRecord["status"], DocumentReference["docStatus"]>;

const encoded = (text: string) => Buffer.from(text, "utf8").toString("base64");
const decoded = (data: string) => Buffer.from(data, "base64").toString("utf8");

/** What a record says, in the elements that hold it. */
function contentOf(
  content: ClinicalContent,
): Pick<DocumentReference, "content" | "masterIdentifier"> {
  const { title } = content;
  if (content.kind === "note") {
    const { noteText } = content;
    // FHIR has no empty value, so a note without a word yet has no data.
    const data = noteText === "" ? {} : { data: encoded(noteText) };
    return { content: [{ attachment: { contentType: NOTE_TYPE, title, ...data } }] };
  }
  return {
    masterIdentifier: {
      value: content.documentReference,
      assigner: { display: content.documentSource },
    },
    content: [{ attachment: { title } }],
  };
}

/** The document that holds a record, keeping whatever else its last version carried. */
export function toDocument(record: ClinicalRecord, current?: DocumentReference): DocumentReference {
  const { content, amends, signature, change, appointmentId } = record;
  const {
    masterIdentifier: _id,
    relatesTo: _relatesTo,
    context: _context,
    ...kept
  } = current ?? {};
  const { serviceDate } = content;
  const sha256 = content.kind === "note" ? null : content.documentSha256;
  return {
    ...kept,
    resourceType: "DocumentReference",
    status: record.status === "entered_in_error" ? "entered-in-error" : "current",
    docStatus: DOC_STATUS[record.status],
    type: codeable(SYSTEM.clinicalKind, content.kind),
    subject: refTo("Patient", record.patientId),
    date: record.createdAt,
    author: [authorRef(record.author)],
    description: content.title,
    ...contentOf(content),
    ...(signature === null ? {} : { authenticator: authorRef(signature.by) }),
    ...(amends === null
      ? {}
      : {
          relatesTo: [
            {
              code: "appends",
              target: refTo("DocumentReference", amends.id),
              extension: [...extInteger("amended-version", amends.version)],
            },
          ],
        }),
    ...(serviceDate === null && appointmentId === null
      ? {}
      : {
          context: {
            ...(serviceDate === null ? {} : { period: { start: serviceDate } }),
            ...(appointmentId === null ? {} : { related: [refTo("Appointment", appointmentId)] }),
          },
        }),
    extension: [
      ...otherExtensions(current, OWN),
      ...extInteger("record-version", record.version),
      ...extInstant("signed-at", signature?.at ?? null),
      ...extString("error-reason", record.errorReason),
      ...extCode("document-sha256", sha256),
      extGroup("record-change", [
        ...extCode("command", change.command),
        ...extInstant("at", change.at),
        { url: extensionUrl("by"), valueReference: authorRef(change.by) },
      ]),
    ],
  };
}

const authorSchema = z.union([z.object({ id: z.string() }), z.object({ email: z.string() })]);
const recordSchema = z
  .object({
    patientId: z.string(),
    appointmentId: z.string().nullable(),
    content: clinicalContentSchema,
    status: clinicalStatusSchema,
    amends: z.object({ id: z.string(), version: z.int().positive() }).nullable(),
    version: z.int().positive(),
    author: authorSchema,
    signature: z.object({ by: authorSchema, at: z.iso.datetime() }).nullable(),
    errorReason: z.string().min(1).nullable(),
    createdAt: z.iso.datetime(),
    change: z.object({
      command: z.enum(CLINICAL_CHANGES),
      by: authorSchema,
      at: z.iso.datetime(),
    }),
  })
  .refine(
    ({ status, signature, errorReason }) =>
      (status === "entered_in_error") === (errorReason !== null) &&
      (status !== "signed" || signature !== null) &&
      (status !== "draft" || signature === null),
  );

const statusIn = ({ docStatus }: DocumentReference) =>
  clinicalStatusSchema.options.find((status) => DOC_STATUS[status] === docStatus);

/** What the elements of a document say, before it is known to make sense. */
function contentIn(document: DocumentReference): unknown {
  const kind = codeIn(document.type, SYSTEM.clinicalKind);
  const shared = {
    kind,
    title: document.description,
    serviceDate: document.context?.period?.start ?? null,
  };
  if (kind === "note") {
    const data = document.content.at(0)?.attachment.data;
    return { ...shared, noteText: data === undefined ? "" : decoded(data) };
  }
  return {
    ...shared,
    documentSource: document.masterIdentifier?.assigner?.display,
    documentReference: document.masterIdentifier?.value,
    documentSha256: codeOf(document, "document-sha256"),
  };
}

/** The record a document holds. One that does not read is an incident, never a record left out. */
export function fromDocument(document: Stored<DocumentReference>): StoredClinicalRecord {
  const parent = document.relatesTo?.find(({ code }) => code === "appends");
  const change = extensionOf(document, "record-change");
  const visit = document.context?.related?.at(0);
  const parsed = recordSchema.safeParse({
    patientId: idFrom(document.subject, "Patient"),
    appointmentId: visit === undefined ? null : (idFrom(visit, "Appointment") ?? undefined),
    content: contentIn(document),
    status: statusIn(document),
    amends:
      parent === undefined
        ? null
        : {
            id: idFrom(parent.target, "DocumentReference"),
            version: integerIn(parent, "amended-version"),
          },
    version: integerIn(document, "record-version"),
    author: authorIn(document.author?.at(0)),
    signature:
      document.authenticator === undefined
        ? null
        : { by: authorIn(document.authenticator), at: instantIn(document, "signed-at") },
    errorReason: stringIn(document, "error-reason"),
    createdAt: document.date === undefined ? null : new Date(document.date).toISOString(),
    change: {
      command: codeOf(change, "command"),
      by: authorIn(extensionOf(change, "by")?.valueReference),
      at: instantIn(change, "at"),
    },
  });
  if (!parsed.success) throw new MedplumFailure("integrity");
  return { ...parsed.data, id: document.id, resource: document };
}
