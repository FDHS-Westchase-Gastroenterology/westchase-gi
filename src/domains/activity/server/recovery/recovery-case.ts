import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import { CASE_KINDS } from "@/domains/activity/contract/recovery";
import type { CaseKind } from "@/domains/activity/contract/recovery";
import {
  codeOf,
  extCode,
  extensionsOf,
  extInstant,
  extString,
  identifierIn,
  idFrom,
  instantIn,
  recordCode,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { extensionUrl, IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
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

const caseSchema = z.object({
  kind: z.enum(CASE_KINDS),
  about: z.array(z.string()).readonly(),
  day: z.string().nullable(),
  /** The receipt the cut-off change would have left, itself a digest. */
  handle: z.string().nullable(),
  family: z.string().nullable(),
  from: z.string().nullable(),
  foundAt: z.iso.datetime(),
  /** Random, and all an alert may say about it. */
  reference: z.string().min(1),
  state: z.enum(["closed", "open"]),
  closedAt: z.iso.datetime().nullable(),
  /** The administrator who closed it; null while it is open, and when the job did. */
  closedBy: z.string().nullable(),
  /** What it is about, for finding it again. */
  finding: z.string().min(1),
});
export type RecoveryCase = Readonly<z.output<typeof caseSchema>>;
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
  extension: [
    ...extCode("case-kind", found.kind),
    ...extCode("case-state", found.state),
    ...found.about.map((reference) => ({
      url: extensionUrl("case-about"),
      valueReference: { reference },
    })),
    ...extString("case-day", found.day),
    ...extString("case-handle", found.handle),
    ...extCode("command-family", found.family),
    ...extString("case-from", found.from),
    ...extString("case-reference", found.reference),
    ...extInstant("found-at", found.foundAt),
    ...extInstant("closed-at", found.closedAt),
  ],
});

export const fromCase = (record: Stored<Basic>): StoredCase => ({
  id: record.id,
  record,
  ...caseSchema.parse({
    kind: codeOf(record, "case-kind"),
    state: codeOf(record, "case-state"),
    about: extensionsOf(record, "case-about").map((one) => one.valueReference?.reference),
    day: stringIn(record, "case-day"),
    handle: stringIn(record, "case-handle"),
    family: codeOf(record, "command-family"),
    from: stringIn(record, "case-from"),
    reference: stringIn(record, "case-reference"),
    foundAt: instantIn(record, "found-at"),
    closedAt: instantIn(record, "closed-at"),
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
