import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import { CASE_KINDS } from "@/domains/activity/contract/recovery";
import type { CaseKind } from "@/domains/activity/contract/recovery";
import { extensionsOf, identifierIn, idFrom, recordCode, refTo } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { extensionUrl, IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { code, fields, instant, native, orNull, text } from "@/platform/medplum/record-fields";
import type { Field, RecordOf } from "@/platform/medplum/record-fields";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";

/* Something the reconciliation job found, as a `Basic`. It points at the records and says what is
   wrong with them in one word. What they contain, and whom they are about, stays in them. */

export interface Finding {
  readonly kind: CaseKind;
  /** The records it is about, as `Type/id`, in any order. */
  readonly about: readonly string[];
  /** The day of the visit it is about. */
  readonly day?: string | null;
  /** The change that was cut off: its handle, its family, and the staff id or service it was from. */
  readonly change?: { readonly handle: string; readonly family: string; readonly from: string };
}

const about: Field<readonly string[]> = {
  names: ["case-about"],
  schema: z.array(z.string()).readonly(),
  write: (references) =>
    references.map((one) => ({
      url: extensionUrl("case-about"),
      valueReference: { reference: one },
    })),
  read: (record) => extensionsOf(record, "case-about").map((one) => one.valueReference?.reference),
};

const caseFields = fields({
  kind: code("case-kind", z.enum(CASE_KINDS)),
  state: code("case-state", z.enum(["closed", "open"])),
  about,
  day: orNull(text("case-day", z.string())),
  /** The receipt the cut-off change would have left, itself a digest. */
  handle: orNull(text("case-handle", z.string())),
  family: orNull(code("command-family", z.string())),
  from: orNull(text("case-from", z.string())),
  /** Random, and all an alert may say about it. */
  reference: text("case-reference", z.string().min(1)),
  foundAt: instant("found-at"),
  closedAt: orNull(instant("closed-at")),
  /** The administrator who closed it; null while it is open, and when the job did. */
  closedBy: native(z.string().nullable()),
  /** What it is about, for finding it again. */
  finding: native(z.string().min(1)),
});
type RecoveryCase = RecordOf<typeof caseFields>;
export type StoredCase = RecoveryCase & { readonly id: string; readonly record: Stored<Basic> };

/** The same trouble always has the same name, however often it is found. */
export const findingName = ({ kind, about, change }: Finding): string =>
  createHash("sha256")
    .update([kind, change?.handle ?? "", ...about.toSorted()].join("\n"))
    .digest("hex");

export const toCase = (found: RecoveryCase, current?: Stored<Basic>): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.recoveryCase),
  identifier: [{ system: IDENTIFIER.finding, value: found.finding }],
  ...(found.closedBy === null ? {} : { author: refTo("Practitioner", found.closedBy) }),
  extension: caseFields.write(found, current),
});

export const fromCase = (record: Stored<Basic>): StoredCase => ({
  id: record.id,
  record,
  ...caseFields.schema.parse({
    ...caseFields.read(record),
    closedBy: idFrom(record.author, "Practitioner"),
    finding: identifierIn(record.identifier, IDENTIFIER.finding),
  }),
});

export async function readCases(reader: FhirReader): Promise<readonly StoredCase[]> {
  const { matches } = await reader.all("Basic", {
    code: token(SYSTEM.record, RECORD.recoveryCase),
  });
  return matches.map((record) => fromCase(record));
}
