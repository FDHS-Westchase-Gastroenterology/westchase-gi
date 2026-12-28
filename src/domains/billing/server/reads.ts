import "server-only";

import type { z } from "zod";

import { billingReadInputSchema } from "@/domains/billing/contract";
import type { billingEntrySchema, BillingReadOutcome } from "@/domains/billing/contract";
import { personIn, readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";

import { readLedger } from "./ledger";
import type { StoredEntry } from "./ledger";

const ENTRIES_PAGE = 100;

const toEntry = (
  { by, at, balanceCents, version, ...entry }: StoredEntry,
  reversals: ReadonlyMap<string | null, string>,
  staff: StaffDirectory,
): z.output<typeof billingEntrySchema> => ({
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
  const seen =
    beforeVersion === null
      ? -1
      : newest.findIndex(({ version }) => String(version) === beforeVersion);
  if (beforeVersion !== null && seen < 0) return { ok: false, code: "invalid_command" };
  const start = seen + 1;
  const page = newest.slice(start, start + ENTRIES_PAGE);
  const more = newest.length > start + page.length;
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
      items: page.map((entry) => toEntry(entry, reversals, staff)),
      total: newest.length,
      nextVersion: more ? (page.at(-1)?.version.toString() ?? null) : null,
    },
  };
}

/** What a patient owes and the entries behind it, newest first. A patient without any owes nothing. */
export async function readPatientBilling(
  actor: Pick<Actor, "id">,
  input: z.input<typeof billingReadInputSchema>,
  reader?: FhirReader,
): Promise<BillingReadOutcome> {
  const parsed = billingReadInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return answerRead<BillingReadOutcome>(actor, {
    action: "billing.read",
    reader,
    assemble: async (fhir) => assemble(fhir, parsed.data),
    shows: (answer) => (answer.ok ? { about: `Patient/${answer.patientId}` } : null),
  });
}
