import "server-only";

import type { Appointment, Basic, Patient, Resource, Stored, Task } from "@/platform/medplum/fhir";
import { identifierIn, stringIn } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { fromReceipt } from "@/platform/medplum/receipt";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";

import type { Finding } from "./recovery-case";

/* Whether every change still has its proof: one receipt for its key, and one event that says who
   made it. Both are written in the transaction that makes the change, so neither can be missing
   unless something wrote to the server beside the portal. */

/** So many ids fit into one search. */
const BATCH = 400;

async function inBatches<Found>(
  values: readonly string[],
  search: (batch: readonly string[]) => Promise<readonly Found[]>,
): Promise<readonly Found[]> {
  const batches: Promise<readonly Found[]>[] = [];
  for (let start = 0; start < values.length; start += BATCH) {
    batches.push(search(values.slice(start, start + BATCH)));
  }
  return (await Promise.all(batches)).flat();
}

const withIdentifiers = async (reader: FhirReader, system: string, values: readonly string[]) =>
  inBatches(values, async (batch) => {
    const identifier = batch.map((value) => token(system, value)).join(",");
    return (await reader.all("Basic", { identifier })).matches;
  });

const refOf = ({ resourceType, id }: Stored<Resource>) => `${resourceType}/${id}`;

function duplicates(receipts: readonly Stored<Basic>[]): Finding[] {
  const byKey = Map.groupBy(
    receipts,
    (one) => identifierIn(one.identifier, IDENTIFIER.receipt) ?? one.id,
  );
  return [...byKey.values()]
    .filter((same) => same.length > 1)
    .map((same) => ({ kind: "duplicate_receipt", about: same.map(refOf) }));
}

/** The first records a change was about, which say more to a person than its receipt. */
function changedBy(receipt: Stored<Basic>): readonly string[] {
  try {
    return fromReceipt(receipt)
      .effects.map(({ reference }) => reference)
      .filter((reference) => /^(?:Appointment|Patient|Task)\//u.test(reference))
      .slice(0, 3);
  } catch {
    return [];
  }
}

/** Checks the proof of everything that was changed from `since` on. */
export async function checkEvidence(reader: FhirReader, since: Date): Promise<readonly Finding[]> {
  const _lastUpdated = `ge${since.toISOString()}`;
  const [receipts, ...changed] = await Promise.all([
    reader.all("Basic", { code: token(SYSTEM.record, RECORD.receipt), _lastUpdated }),
    reader.all("Appointment", { _lastUpdated }),
    reader.all("Patient", { _lastUpdated }),
    reader.all("Task", { _lastUpdated }),
  ]);
  const keys = receipts.matches.flatMap(
    (one) => identifierIn(one.identifier, IDENTIFIER.receipt) ?? [],
  );
  const known = new Set(
    receipts.matches.flatMap((one) => identifierIn(one.identifier, IDENTIFIER.change) ?? []),
  );
  const marked = changed
    .flatMap(({ matches }): readonly Stored<Appointment | Patient | Task>[] => matches)
    .map((record) => ({ record, change: stringIn(record, "change") }));
  const unknown = new Set(
    marked.flatMap(({ change }) => (change === null || known.has(change) ? [] : [change])),
  );

  const [sameKeys, earlier, events] = await Promise.all([
    withIdentifiers(reader, IDENTIFIER.receipt, [...new Set(keys)]),
    withIdentifiers(reader, IDENTIFIER.change, [...unknown]),
    inBatches(receipts.matches.map(refOf), async (batch) => {
      const type = token(SYSTEM.audit, "business");
      return (await reader.all("AuditEvent", { type, entity: batch.join(",") })).matches;
    }),
  ]);
  for (const receipt of earlier)
    known.add(identifierIn(receipt.identifier, IDENTIFIER.change) ?? "");
  const witnessed = new Set(
    events.flatMap(({ entity = [] }) => entity.map(({ what }) => what?.reference)),
  );
  return [
    ...duplicates(sameKeys),
    ...receipts.matches
      .filter((receipt) => !witnessed.has(refOf(receipt)))
      .map((receipt): Finding => ({
        kind: "missing_evidence",
        about: [refOf(receipt), ...changedBy(receipt)],
      })),
    ...marked
      .filter(({ change }) => change === null || !known.has(change))
      .map(({ record }): Finding => ({ kind: "missing_evidence", about: [refOf(record)] })),
  ];
}
