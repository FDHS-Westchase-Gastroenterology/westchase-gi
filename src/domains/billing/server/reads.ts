import "server-only";

import type { z } from "zod";

import { billingReadInputSchema } from "@/domains/billing/contract";
import type { BillingEntry, BillingReadOutcome } from "@/domains/billing/contract";
import { personIn, readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { paginateBefore } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { readerOf } from "@/platform/session/answer-read";

import { readLedger } from "./ledger";
import type { StoredEntry } from "./ledger";

const ENTRIES_PAGE = 100;

const toEntry = (
  { by, at, balanceCents, version, ...entry }: StoredEntry,
  reversals: ReadonlyMap<string | null, string>,
  staff: StaffDirectory,
): BillingEntry => ({
  ...entry,
  resultingBalanceCents: balanceCents,
  version: String(version),
  reversedBy: reversals.get(entry.id) ?? null,
  actor: personIn(staff, by),
  occurredAt: at,
});

async function assemble(
  reader: FhirReader,
  { patientId, beforeVersion }: z.output<typeof billingReadInputSchema>,
): Promise<BillingReadOutcome> {
  if ((await reader.read("Patient", patientId)) === null) {
    return { ok: false, code: "patient_not_found" };
  }
  const [ledger, staff] = await Promise.all([
    readLedger(reader, patientId),
    readStaffDirectory(reader),
  ]);
  const newest = ledger.entries.toReversed();
  const paged = paginateBefore(
    newest,
    ({ version }) => String(version),
    beforeVersion,
    ENTRIES_PAGE,
  );
  if (paged === null) return { ok: false, code: "invalid_command" };
  const reversals = new Map(
    newest
      .filter(({ kind }) => kind === "reversal")
      .map(({ id, sourceEntryId }) => [sourceEntryId, id]),
  );
  return {
    ok: true,
    patientId,
    currency: "USD",
    balanceCents: ledger.balanceCents,
    version: String(ledger.version),
    entries: {
      items: paged.items.map((entry) => toEntry(entry, reversals, staff)),
      total: paged.total,
      nextVersion: paged.next,
    },
  };
}

/** What a patient owes and the entries behind it, newest first. A patient without any owes nothing. */
export const readPatientBilling = readerOf({
  action: "billing.read",
  input: billingReadInputSchema,
  invalid: { ok: false, code: "invalid_command" },
  assemble,
  shows: ({ patientId }) => ({ about: `Patient/${patientId}` }),
});
