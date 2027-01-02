import { REQUEST_TASKS } from "@/domains/requests/server/request-task";
import type { Json, JsonObject } from "@/platform/json";
import { asJsonObject, jsonSchema } from "@/platform/json";
import {
  codeAmong,
  extensionOf,
  idFrom,
  identifierIn,
  isRecord,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Resource, Stored } from "@/platform/medplum/fhir";
import { extensionUrl, IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { Transaction } from "@/platform/medplum/transaction";

import { compare } from "../compare";
import type { Finding } from "../compare";
import { Crosswalk } from "../crosswalk";
import type { CrosswalkType } from "../crosswalk";
import type { Move, Unit } from "../engine";
import { signers } from "../units/clinical";
import { days, offices, providers, recipients, visitTypes } from "../units/practice";
import { deliveries, linkedRequests } from "../units/requests";
import { memories, people } from "../units/staff";

/* Dry-run unit comparison: every record a unit of the move would write today must match what the
   project holds, word for word (normalized for server-assigned ids, metadata, and write marks). */

interface Entry {
  readonly ref: string;
  readonly resource: Resource;
}
type NameOf = (resource: Resource) => string | null;
type NameAll = (entries: readonly Entry[]) => ReadonlyMap<string, string>;

const DEFAULT_IGNORED = new Set([extensionUrl("change")]);

/** Every reference to one of these records by the record's own logical name. */
const inNames = (resource: Resource, names: ReadonlyMap<string, string>): JsonObject => {
  const text = JSON.stringify(resource).replaceAll(
    /"(?:urn:uuid:|[A-Z][A-Za-z]+\/)[\w-]+"/gu,
    (reference) => {
      const name = names.get(reference.slice(1, -1));
      return name === undefined ? reference : JSON.stringify(name);
    },
  );
  return asJsonObject(jsonSchema.parse(JSON.parse(text))) ?? {};
};

/** What a record says, without what only its writing gave it. The server keeps no empty lists. */
function factsOf(
  resource: Resource,
  names: ReadonlyMap<string, string>,
  ignoredUrls: ReadonlySet<string>,
): JsonObject {
  const { id: _id, meta: _meta, extension = [], ...facts } = inNames(resource, names);
  const own = Array.isArray(extension) ? extension : [];
  return {
    ...Object.fromEntries(
      Object.entries(facts).filter(([, fact]) => !Array.isArray(fact) || fact.length > 0),
    ),
    extension: own.filter((item: Json) => {
      const url = asJsonObject(item)?.url;
      return typeof url !== "string" || !ignoredUrls.has(url);
    }),
  };
}

/** A non-mutating Crosswalk view for dry-running unit steps during reconcile. */
class DryCrosswalk extends Crosswalk {
  readonly #real: Crosswalk;
  readonly #promised = new Map<string, string>();

  constructor(real: Crosswalk) {
    super();
    this.#real = real;
  }

  override async load(): Promise<void> {
    await Promise.resolve();
  }
  override promise(type: CrosswalkType, former: string, reference: string): void {
    this.#promised.set(`${type}/${former}`, reference);
  }
  override settle(): void {}
  override withdraw(): void {
    this.#promised.clear();
  }
  override find(type: CrosswalkType, former: string | null): string | null {
    if (former === null) return null;
    return this.#promised.get(`${type}/${former}`) ?? this.#real.find(type, former);
  }
  override get(type: CrosswalkType, former: string): string {
    return this.#promised.get(`${type}/${former}`) ?? this.#real.get(type, former);
  }
}

async function dryRun(unit: Unit, move: Move): Promise<readonly Entry[]> {
  const rawMove: Move = { ...move, ids: new DryCrosswalk(move.ids) };
  const entries: Entry[] = [];
  for (const step of await unit.steps(rawMove)) {
    const tx = new Transaction();
    // Each dry-run step inspects only what the unit would write.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await step(tx);
    for (const { fullUrl = "", request, resource } of tx.bundle().entry ?? []) {
      if (resource !== undefined) {
        entries.push({ ref: fullUrl !== "" ? fullUrl : (request?.url ?? ""), resource });
      }
    }
  }
  return entries;
}

const byDirectName =
  (nameOf: NameOf): NameAll =>
  (entries) =>
    new Map(
      entries.flatMap(({ ref, resource }) => {
        const name = nameOf(resource);
        return name === null ? [] : [[ref, name] as const];
      }),
    );

/** Compares a unit's dry-run resource graph against stored records, optionally split into multiple findings. */
async function compareGraph(
  {
    unit,
    move,
    stored,
    nameAll,
    ignore = [],
  }: {
    readonly unit: Unit;
    readonly move: Move;
    readonly stored: readonly Stored<Resource>[];
    readonly nameAll: NameAll;
    readonly ignore?: readonly string[];
  },
  subjects: readonly {
    readonly subject: string;
    readonly match?: (resource: Resource) => boolean;
    readonly key?: (name: string) => string;
  }[],
): Promise<readonly Finding[]> {
  const ignoredUrls = new Set([...DEFAULT_IGNORED, ...ignore.map((name) => extensionUrl(name))]);
  const draftEntries = await dryRun(unit, move);
  const storedEntries: readonly Entry[] = stored.map((resource) => ({
    ref: `${resource.resourceType}/${resource.id}`,
    resource,
  }));
  const draftNames = nameAll(draftEntries);
  const storedNames = nameAll(storedEntries);
  return subjects.map(({ subject, match = () => true, key = (name) => name }) =>
    compare(
      subject,
      draftEntries.flatMap(({ ref, resource }) => {
        const name = draftNames.get(ref);
        if (name === undefined || !match(resource)) return [];
        const id = key(name);
        return [{ former: id, id, facts: factsOf(resource, draftNames, ignoredUrls) }];
      }),
      new Map(
        storedEntries.flatMap(({ ref, resource }) => {
          const name = storedNames.get(ref);
          if (name === undefined || !match(resource)) return [];
          return [[key(name), factsOf(resource, storedNames, ignoredUrls)] as const];
        }),
      ),
    ),
  );
}

export async function compareWritten(
  subject: string,
  {
    unit,
    move,
    nameOf,
    ignore,
  }: {
    readonly unit: Unit;
    readonly move: Move;
    readonly nameOf: NameOf;
    readonly ignore?: readonly string[];
  },
  stored: readonly Stored<Resource>[],
): Promise<Finding> {
  const [finding] = await compareGraph(
    { unit, move, stored, nameAll: byDirectName(nameOf), ignore },
    [{ subject }],
  );
  return finding;
}

const identifiersOf = (record: Resource) =>
  "identifier" in record && Array.isArray(record.identifier) ? record.identifier : undefined;
const legacyKey = (record: Resource) => identifierIn(identifiersOf(record), IDENTIFIER.legacy);
const providerKey = (record: Resource) => identifierIn(identifiersOf(record), IDENTIFIER.provider);
const subjectKey = (record: Resource, type: "Practitioner" | "Task") =>
  "subject" in record && record.subject !== undefined && !Array.isArray(record.subject)
    ? idFrom(record.subject, type)
    : null;

export async function comparePeople(move: Move): Promise<readonly Finding[]> {
  const { reader, people: known } = move;
  const formerIndex = new Map(known.former.map((email, index) => [email, `author ${index + 1}`]));
  const [practitioners, roles, intents, memberStates, releases, prefs] = await Promise.all([
    reader.all("Practitioner", { identifier: `${IDENTIFIER.legacy}|` }),
    reader.all("PractitionerRole"),
    reader.all("Basic", { code: `${SYSTEM.record}|${RECORD.staffIntent}` }),
    reader.all("Basic", { code: `${SYSTEM.record}|${RECORD.member}` }),
    reader.all("Basic", { code: `${SYSTEM.record}|${RECORD.release}` }),
    reader.all("Basic", { code: `${SYSTEM.record}|${RECORD.preference}` }),
  ]);
  const [[staffFinding], memoryFinding] = await Promise.all([
    compareGraph(
      {
        unit: people,
        move,
        stored: [...practitioners.matches, ...roles.matches, ...intents.matches],
        ignore: ["requested-at"],
        nameAll: (entries) => {
          const owners = new Map<string, string>();
          const names = new Map<string, string>();
          for (const { ref, resource } of entries) {
            if (resource.resourceType !== "Practitioner") continue;
            const legacy = legacyKey(resource);
            if (legacy === null) continue;
            const label = formerIndex.get(legacy) ?? legacy;
            owners.set(ref, label);
            names.set(ref, `person:${label}`);
          }
          for (const { ref, resource } of entries) {
            const target =
              resource.resourceType === "PractitionerRole"
                ? resource.practitioner?.reference
                : resource.resourceType === "Basic" && isRecord(resource, RECORD.staffIntent)
                  ? resource.subject?.reference
                  : undefined;
            if (target === undefined) continue;
            const kind = resource.resourceType === "PractitionerRole" ? "role" : "intent";
            names.set(ref, `${kind}:${owners.get(target) ?? target}`);
          }
          return names;
        },
      },
      [{ subject: "staff" }],
    ),
    compareWritten(
      "staff memories",
      {
        unit: memories,
        move,
        nameOf: (record) => {
          if (record.resourceType !== "Basic") return null;
          const who = subjectKey(record, "Practitioner");
          if (who === null) return null;
          if (isRecord(record, RECORD.member)) return `member:${who}`;
          if (isRecord(record, RECORD.release))
            return `release:${who}:${stringIn(record, "release-id") ?? ""}`;
          return isRecord(record, RECORD.preference) ? `preference:${who}` : null;
        },
      },
      [...memberStates.matches, ...releases.matches, ...prefs.matches],
    ),
  ]);
  return [staffFinding, memoryFinding];
}

export async function comparePractice(move: Move): Promise<readonly Finding[]> {
  const { reader } = move;
  const [locations, services, schedules, configs, providerDocs, daySlots, orgs] = await Promise.all(
    [
      reader.all("Location"),
      reader.all("HealthcareService"),
      reader.all("Schedule"),
      reader.all("Basic", { code: `${SYSTEM.record}|${RECORD.configuration}` }),
      reader.all("Practitioner", { identifier: `${IDENTIFIER.provider}|` }),
      reader.all("Slot", { identifier: `${IDENTIFIER.legacy}|` }),
      reader.all("Organization", { identifier: `${IDENTIFIER.practice}|` }),
    ],
  );
  const isOfficeSchedule = (schedule: (typeof schedules.matches)[number]) =>
    codeAmong(schedule.serviceCategory, SYSTEM.scheduleUse) === "office";
  const [providersFinding] = await compareGraph(
    {
      unit: providers,
      move,
      stored: [...providerDocs.matches, ...schedules.matches.filter((s) => !isOfficeSchedule(s))],
      nameAll: (entries) => {
        const owners = new Map<string, string>();
        const names = new Map<string, string>();
        for (const { ref, resource } of entries) {
          if (resource.resourceType !== "Practitioner") continue;
          const key = providerKey(resource);
          if (key === null) continue;
          owners.set(ref, key);
          names.set(ref, `provider:${key}`);
        }
        for (const { ref, resource } of entries) {
          if (resource.resourceType !== "Schedule") continue;
          const use = codeAmong(resource.serviceCategory, SYSTEM.scheduleUse);
          const target = resource.actor[0]?.reference ?? "";
          if (use !== null) {
            names.set(
              ref,
              `schedule:${owners.get(target) ?? target}:${use}:${resource.planningHorizon?.start ?? ""}`,
            );
          }
        }
        return names;
      },
    },
    [{ subject: "providers" }],
  );
  return [
    await compareWritten("offices", { unit: offices, move, nameOf: legacyKey }, locations.matches),
    await compareWritten(
      "visit types and settings",
      {
        unit: visitTypes,
        move,
        nameOf: (r) => {
          if (r.resourceType === "HealthcareService") {
            const typeId = identifierIn(r.identifier, IDENTIFIER.visitType);
            const officeId = idFrom(r.location?.[0], "Location");
            return typeId !== null && officeId !== null ? `service:${typeId}@${officeId}` : null;
          }
          if (r.resourceType === "Schedule") {
            const officeId = idFrom(r.actor[0], "Location");
            return officeId === null ? null : `office-schedule:${officeId}`;
          }
          return r.resourceType === "Basic" && isRecord(r, RECORD.configuration)
            ? "configuration"
            : null;
        },
      },
      [...services.matches, ...schedules.matches.filter(isOfficeSchedule), ...configs.matches],
    ),
    providersFinding,
    await compareWritten("single days", { unit: days, move, nameOf: legacyKey }, daySlots.matches),
    await compareWritten(
      "notification recipients",
      {
        unit: recipients,
        move,
        nameOf: (r) => (r.resourceType === "Organization" ? "practice" : null),
      },
      orgs.matches,
    ),
  ];
}

export async function compareRequests(move: Move): Promise<readonly Finding[]> {
  const { reader } = move;
  const [tasks, persons, responses, holds] = await Promise.all([
    reader.all("Task", REQUEST_TASKS),
    reader.all("Person"),
    reader.all("QuestionnaireResponse"),
    reader.all("Basic", { code: `${SYSTEM.record}|${RECORD.hold}` }),
  ]);
  return compareGraph(
    {
      unit: linkedRequests,
      move,
      stored: [...tasks.matches, ...persons.matches, ...responses.matches, ...holds.matches],
      nameAll: (entries) => {
        const taskKey = new Map<string, string>();
        const names = new Map<string, string>();
        for (const { ref, resource } of entries) {
          if (resource.resourceType !== "Task") continue;
          const key = legacyKey(resource);
          if (key === null) continue;
          taskKey.set(ref, key);
          names.set(ref, `task:${key}`);
          const requester = extensionOf(resource, "requester")?.valueReference?.reference;
          if (requester !== undefined) names.set(requester, `person:${key}`);
          if (resource.focus?.reference !== undefined) {
            names.set(resource.focus.reference, `answers:${key}`);
          }
        }
        for (const { ref, resource } of entries) {
          if (resource.resourceType === "Basic" && isRecord(resource, RECORD.hold)) {
            const owner = taskKey.get(resource.subject?.reference ?? "");
            if (owner !== undefined) names.set(ref, `hold:${owner}`);
          }
        }
        return names;
      },
    },
    [
      {
        subject: "requests",
        match: (r) => r.resourceType === "Task",
        key: (name) => name.slice("task:".length),
      },
      { subject: "request details", match: (r) => r.resourceType !== "Task" },
    ],
  );
}

export async function compareDeliveries(move: Move): Promise<readonly Finding[]> {
  const { matches } = await move.reader.all("Communication", {
    category: `${SYSTEM.delivery}|new-request`,
  });
  return [
    await compareWritten(
      "what became of emails",
      {
        unit: deliveries,
        move,
        nameOf: (record) =>
          record.resourceType === "Communication"
            ? identifierIn(record.identifier, IDENTIFIER.delivery)
            : null,
      },
      matches,
    ),
  ];
}

export async function compareSigners(move: Move): Promise<Finding> {
  const { matches } = await move.reader.all("Basic", {
    code: `${SYSTEM.record}|${RECORD.signer}`,
  });
  return compareWritten(
    "clinical signers",
    {
      unit: signers,
      move,
      nameOf: (r) =>
        r.resourceType === "Basic" && isRecord(r, RECORD.signer)
          ? subjectKey(r, "Practitioner")
          : null,
    },
    matches,
  );
}
