import "server-only";

import { z } from "zod";

import {
  CLINICAL_CHANGES,
  clinicalContentSchema,
  clinicalStatusSchema,
} from "@/domains/clinical/contract";
import type { ClinicalContent } from "@/domains/clinical/contract";
import {
  codeable,
  codeIn,
  extInteger,
  idFrom,
  integerIn,
  isoOf,
  refTo,
} from "@/platform/medplum/fhir";
import type { DocumentReference, Stored } from "@/platform/medplum/fhir";
import { SYSTEM } from "@/platform/medplum/names";
import {
  code,
  fields,
  group,
  instant,
  orNull,
  text,
  version,
  whole,
} from "@/platform/medplum/record-fields";
import { author, authorIn, authorRef, authorSchema } from "@/platform/session/member";

/* A clinical note, or a pointer to a document kept elsewhere, as a `DocumentReference`. A note's
   words are its attachment. A document has no attachment to open: only where it is kept, the name
   it has there and the digest that came with it. Every version says which command made it, by whom
   and when, so the server's own history is the record's history. */

/** What a document holds of it that FHIR has no element for. */
const documentFields = fields({
  version: version("record-version"),
  signedAt: orNull(instant("signed-at")),
  errorReason: orNull(text("error-reason", z.string().min(1))),
  documentSha256: orNull(code("document-sha256", z.string())),
  /** What made this version. */
  change: group(
    "record-change",
    fields({
      command: code("command", z.enum(CLINICAL_CHANGES)),
      at: instant("at"),
      by: author("by"),
    }),
  ),
});

const recordSchema = documentFields.schema
  .pick({ version: true, errorReason: true, change: true })
  .extend({
    patientId: z.string(),
    appointmentId: z.string().nullable(),
    content: clinicalContentSchema,
    status: clinicalStatusSchema,
    /** The signed record this one amends, and the version its author amended. */
    amends: z.object({ id: z.string(), version: z.int().positive() }).nullable(),
    author: authorSchema,
    signature: z.object({ by: authorSchema, at: z.iso.datetime() }).nullable(),
    createdAt: z.iso.datetime(),
  })
  .refine(
    ({ status, signature, errorReason }) =>
      (status === "entered_in_error") === (errorReason !== null) &&
      (status !== "signed" || signature !== null) &&
      (status !== "draft" || signature === null),
  );
export type ClinicalRecord = Readonly<z.output<typeof recordSchema>>;

export interface StoredClinicalRecord extends ClinicalRecord {
  readonly id: string;
  readonly resource: Stored<DocumentReference>;
}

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
  const { content, amends, signature, appointmentId } = record;
  const {
    masterIdentifier: _id,
    relatesTo: _relatesTo,
    context: _context,
    ...kept
  } = current ?? {};
  const { serviceDate } = content;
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
    extension: documentFields.write(
      {
        ...record,
        signedAt: signature?.at ?? null,
        documentSha256: content.kind === "note" ? null : content.documentSha256,
      },
      current,
    ),
  };
}

const statusIn = ({ docStatus }: DocumentReference) =>
  clinicalStatusSchema.options.find((status) => DOC_STATUS[status] === docStatus);

/** What the elements of a document say, before it is known to make sense. */
function contentIn(document: DocumentReference, documentSha256: unknown): unknown {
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
    documentSha256,
  };
}

/** The record a document holds. */
export function fromDocument(document: Stored<DocumentReference>): StoredClinicalRecord {
  const parent = document.relatesTo?.find(({ code }) => code === "appends");
  const visit = document.context?.related?.at(0);
  const { signedAt, documentSha256, ...found } = documentFields.read(document);
  const record = whole(recordSchema, {
    ...found,
    patientId: idFrom(document.subject, "Patient"),
    appointmentId: visit === undefined ? null : (idFrom(visit, "Appointment") ?? undefined),
    content: contentIn(document, documentSha256),
    status: statusIn(document),
    amends:
      parent === undefined
        ? null
        : {
            id: idFrom(parent.target, "DocumentReference"),
            version: integerIn(parent, "amended-version"),
          },
    author: authorIn(document.author?.at(0)),
    signature:
      document.authenticator === undefined
        ? null
        : { by: authorIn(document.authenticator), at: signedAt },
    createdAt: isoOf(document.date),
  });
  return { ...record, id: document.id, resource: document };
}
