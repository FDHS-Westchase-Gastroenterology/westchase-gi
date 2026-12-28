import { fromAuditEvent } from "@/domains/activity/server/business-event";
import type { JsonObject } from "@/platform/json";
import { LEGACY_EPOCH } from "@/platform/medplum/command-signature";
import { identifierIn, stringIn } from "@/platform/medplum/fhir";
import type { Identifier } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { fromReceipt } from "@/platform/medplum/receipt";

import { compare, inOneOrder, none } from "../compare";
import type { Finding } from "../compare";
import type { Move } from "../engine";
import { events } from "../units/events";
import { auditIdsBy } from "../units/former-audit";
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
  const { source, reader, people } = move;
  const audit = source.rows("audit_log");
  const visits = auditIdsBy(audit, "appointments");
  const settings = auditIdsBy(audit, "scheduling");
  const patients = auditIdsBy(audit, "patients");
  // A change without an audit row is told under its own id.
  const untold = [
    ...source.rows("scheduling_changes").flatMap((row) => {
      const find = row.entity === "appointment" ? visits : settings;
      const action = `${row.entity === "appointment" ? "appointment" : "scheduling"}.${row.command}`;
      return find(row.entity_id, row.version) === null
        ? [{ ...row, action, at: row.occurred_at }]
        : [];
    }),
    ...source
      .rows("patient_revisions")
      .flatMap((row) =>
        patients(row.patient_id, row.version) === null
          ? [{ ...row, action: `patient.${row.command}`, at: row.occurred_at }]
          : [],
      ),
  ];
  const { matches } = await reader.all("AuditEvent", BUSINESS);
  const told = matches.flatMap((record) => {
    const id = stringIn(record, "legacy-id");
    if (id === null) return [];
    const { occurredAt: at, action, actor } = fromAuditEvent(record);
    return [{ id, facts: { at, action, by: { ...actor } } }];
  });
  const actorOf = (address: string): JsonObject => {
    const actor = people.actor(null, address);
    return actor.kind === "staff" ? { id: actor.id } : { service: actor.name };
  };
  return [
    compare(
      "events",
      [...audit, ...untold].map(({ id, at, action, actor_email: address }) => ({
        former: id,
        id,
        facts: { at, action, by: actorOf(address) },
      })),
      new Map(told.map(({ id, facts }) => [id, facts])),
    ),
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
      twiceIn(told, ({ id }) => id).map(({ id }) => id),
    ),
  ];
}

const FAMILIES = {
  scheduling: "scheduling_command_receipts",
  patient: "patient_command_receipts",
  clinical: "clinical_command_receipts",
  billing: "patient_billing_receipts",
  request: "request_command_receipts",
} as const;

async function compareReceipts(move: Move): Promise<readonly Finding[]> {
  const { source, reader } = move;
  const { matches } = await reader.all("Basic", { code: `${SYSTEM.record}|${RECORD.receipt}` });
  const former = matches.filter((record) => fromReceipt(record).signature.epoch === LEGACY_EPOCH);
  const kept = former.map((record) => fromReceipt(record));
  const expected = [
    ...Object.entries(FAMILIES).map(([family, table]) => ({
      family,
      digests: source.rows(table).map((row) => row.fingerprint),
    })),
    {
      family: "staff-request",
      digests: source.rows("staff_request_receipts").map((row) => row.payload_fingerprint),
    },
  ];
  const byFamily = compare(
    "command receipts",
    expected
      .filter(({ digests }) => digests.length > 0)
      .map(({ family, digests }) => ({
        former: family,
        id: family,
        facts: { count: digests.length, digests: inOneOrder(digests) },
      })),
    new Map(
      [...Map.groupBy(kept, ({ family }) => family)].map(([family, own]) => [
        family,
        {
          count: own.length,
          digests: inOneOrder(own.map(({ signature }) => signature.digest)),
        },
      ]),
    ),
  );
  return [
    byFamily,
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

/** Every type of record an import writes, or finds in the project it fills. */
const TYPES = [
  "Account",
  "Appointment",
  "AuditEvent",
  "Basic",
  "ChargeItem",
  "Communication",
  "DocumentReference",
  "HealthcareService",
  "Location",
  "Organization",
  "Patient",
  "Person",
  "Practitioner",
  "PractitionerRole",
  "Provenance",
  "QuestionnaireResponse",
  "Schedule",
  "Slot",
  "Task",
] as const;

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
    // The server keeps events of its own beside the portal's.
    TYPES.map(async (type) => reader.all(type, type === "AuditEvent" ? BUSINESS : {})),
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
