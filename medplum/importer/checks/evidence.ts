import { LEGACY_EPOCH } from "@/platform/medplum/command-signature";
import { identifierIn, stringIn } from "@/platform/medplum/fhir";
import type { Identifier } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { fromReceipt } from "@/platform/medplum/receipt";
import { WRITABLE } from "@/platform/medplum/transaction";

import { none } from "../compare";
import type { Finding } from "../compare";
import type { Move } from "../engine";
import { events } from "../units/events";
import { patientEvents } from "../units/patients";
import { receipts } from "../units/receipts";
import { compareWritten } from "./written";

/* What was recorded about the changes themselves, and what has to hold for all records at once:
   every reference leads somewhere, and no key is held twice. */

const BUSINESS = { type: `${SYSTEM.audit}|business` };

/** Whatever has the same name as something before it. */
const twiceIn = <Item>(items: readonly Item[], nameOf: (item: Item) => string): readonly Item[] => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const name = nameOf(item);
    const isKnown = seen.has(name);
    seen.add(name);
    return isKnown;
  });
};

async function compareEvents(move: Move): Promise<readonly Finding[]> {
  const { matches } = await move.reader.all("AuditEvent", BUSINESS);
  const ids = matches.flatMap((record) => {
    const id = stringIn(record, "legacy-id");
    return id === null ? [] : [id];
  });
  return [
    await compareWritten(
      "what events say",
      {
        unit: {
          name: "all events",
          steps: async (all) => [...(await events.steps(all)), ...(await patientEvents.steps(all))],
        },
        move,
        nameOf: (record) =>
          record.resourceType === "AuditEvent" ? stringIn(record, "legacy-id") : null,
      },
      matches,
    ),
    none(
      "events told twice",
      twiceIn(ids, (id) => id),
    ),
  ];
}

async function compareReceipts(move: Move): Promise<readonly Finding[]> {
  const { matches } = await move.reader.all("Basic", {
    code: `${SYSTEM.record}|${RECORD.receipt}`,
  });
  const former = matches.filter((record) => fromReceipt(record).signature.epoch === LEGACY_EPOCH);
  return [
    await compareWritten(
      "what receipts say",
      {
        unit: receipts,
        move,
        nameOf: (record) =>
          record.resourceType === "Basic"
            ? identifierIn(record.identifier, IDENTIFIER.receipt)
            : null,
      },
      former,
    ),
  ];
}

/** Every reference in a record, wherever it stands. */
function referencesIn(value: unknown): readonly string[] {
  if (Array.isArray(value)) return value.flatMap((item: unknown) => referencesIn(item));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, member]: [string, unknown]) =>
    name === "reference" && typeof member === "string" ? [member] : referencesIn(member),
  );
}

/** The offices' records of one visit type share its id, so theirs is not a key. */
const isKey = ({ system }: Identifier) => system !== IDENTIFIER.visitType;

async function compareWhole({ reader }: Move): Promise<readonly Finding[]> {
  const found = await Promise.all(
    // An import writes nothing else. The server keeps events of its own beside the portal's.
    WRITABLE.map(async (type) => reader.all(type, type === "AuditEvent" ? BUSINESS : {})),
  );
  const records = found.flatMap(({ matches }) => [...matches]);
  const known = new Set(records.map(({ resourceType, id }) => `${resourceType}/${id}`));
  const keys = records.flatMap((record) =>
    [("identifier" in record ? record.identifier : undefined) ?? []]
      .flat()
      .filter((identifier) => isKey(identifier))
      .map((identifier) => ({ record, identifier })),
  );
  return [
    none(
      "references that lead nowhere",
      records.flatMap((record) =>
        // Who wrote a record, and in which project, is the server's to say.
        referencesIn({ ...record, meta: undefined })
          .filter((reference) => !known.has(reference))
          .map((reference) => `${record.resourceType}/${record.id} to ${reference}`),
      ),
    ),
    none(
      "keys held twice",
      // The key itself may be somebody's address.
      twiceIn(keys, ({ record, identifier: { system, value } }) =>
        [record.resourceType, system, value].join(" "),
      ).map(({ record }) => `${record.resourceType}/${record.id}`),
    ),
  ];
}

export async function compareEvidence(move: Move): Promise<readonly Finding[]> {
  return [
    ...(await compareEvents(move)),
    ...(await compareReceipts(move)),
    ...(await compareWhole(move)),
  ];
}
