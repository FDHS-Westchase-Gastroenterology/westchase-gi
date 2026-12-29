import { randomUUID } from "node:crypto";

import { asJsonArray, asJsonObject } from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import { toAuditEvent } from "@/platform/medplum/command";
import type { AuditDraft, CommandActor } from "@/platform/medplum/command";
import type { MedplumConnection } from "@/platform/medplum/connection";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  extInstant,
  extString,
  instantIn,
  otherExtensions,
  stringIn,
} from "@/platform/medplum/fhir";
import type {
  Appointment,
  Basic,
  DocumentReference,
  Extension,
  Patient,
  Stored,
} from "@/platform/medplum/fhir";
import { IDENTIFIER } from "@/platform/medplum/names";
import { receiptName, toReceipt } from "@/platform/medplum/receipt";
import type { CommandScope } from "@/platform/medplum/receipt";
import { readRevision } from "@/platform/medplum/revision";
import { FhirReader, token } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";

import { readManifest } from "../operator/definitions";
import type { Crosswalk } from "./crosswalk";
import type { People } from "./people";
import type { Row } from "./schema";
import type { Source } from "./source";

/* Moves an export into an empty project, step by step. Each step is one transaction that also
   moves the practice revision on and leaves a receipt, exactly like a command of the portal, so
   it is there whole or not at all, and a second run skips it. Nobody else can write meanwhile:
   the importer works only while writes are held, and its access policy holds it to that. */

export interface Move {
  readonly source: Source;
  readonly reader: FhirReader;
  readonly ids: Crosswalk;
  readonly people: People;
  readonly now: Date;
}

export type Step = (tx: Transaction) => Promise<void> | void;

export interface Unit {
  readonly name: string;
  readonly steps: (move: Move) => Promise<readonly Step[]> | readonly Step[];
}

export class ImportRefused extends Error {
  override readonly name = "ImportRefused";
}

const FAMILY = "import";
const IDENTITY = "importer";
const ATTEMPTS = 4;
const VERIFIED = "verified";
const DISPUTED = "disputed";

const scopeOf = (key: string): CommandScope => ({ family: FAMILY, actor: IDENTITY, key });

export function toFormerEvent(
  formerId: string,
  {
    actor,
    audit,
    at,
  }: { readonly actor: CommandActor; readonly audit: AuditDraft; readonly at: string },
): ReturnType<typeof toAuditEvent> {
  const event = toAuditEvent({ actor, audit, at, receipt: null, identity: IDENTITY });
  return { ...event, extension: [...(event.extension ?? []), ...extString("legacy-id", formerId)] };
}

export async function openRevision(reader: FhirReader, source: Source): Promise<Stored<Basic>> {
  const revision = await readRevision(reader);
  if (instantIn(revision, "writes-held-at") === null) {
    throw new ImportRefused("Hold writes first: an import never runs beside the portal");
  }
  if (stringIn(revision, "definitions-digest") !== readManifest().digest) {
    throw new ImportRefused("Deploy these definitions first: the project has others");
  }
  const begun = stringIn(revision, "import-source");
  if (begun !== null && begun !== source.digest) {
    throw new ImportRefused("This project already holds an import of another export");
  }
  return revision;
}

const movedOn = (revision: Stored<Basic>, more: readonly Extension[]): Basic => ({
  ...revision,
  extension: [
    ...extString("nonce", randomUUID()),
    ...otherExtensions(revision, ["nonce", "import-source", "import-verified-at"]),
    ...more,
  ],
});

async function carryOut(
  connection: MedplumConnection,
  { source, reader, ids }: Move,
  key: string,
  step: Step,
): Promise<"done" | "known"> {
  for (let attempt = 1; ; attempt += 1) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const revision = await openRevision(reader, source);
    const done =
      (await reader.only("Basic", {
        identifier: token(IDENTIFIER.receipt, receiptName(scopeOf(key))),
      })) !== null;
    if (done) {
      if (attempt > 1) await ids.load(reader);
      return "known";
    }
    const tx = new Transaction();
    await step(tx);
    const at = new Date().toISOString();
    const effects = tx.effects();
    const receipt = tx.create(
      toReceipt({
        scope: scopeOf(key),
        author: null,
        signature: { epoch: FAMILY, digest: source.digest },
        action: "import.batch",
        changeId: tx.changeId,
        answer: null,
        owns: (reference) => tx.owns(reference),
        effects,
        at,
      }),
    );
    tx.create(
      toAuditEvent({
        actor: { kind: "service", name: IDENTITY },
        audit: {
          action: "import.batch",
          effect: "C",
          about: [],
          details: { step: key, records: effects.length },
        },
        identity: IDENTITY,
        receipt,
        at,
      }),
    );
    tx.update(
      revision,
      movedOn(revision, [
        ...extString("import-source", source.digest),
        ...extInstant("import-verified-at", key.startsWith(VERIFIED) ? at : null),
      ]),
    );
    try {
      ids.settle(await tx.commit(connection));
      return "done";
    } catch (error) {
      ids.withdraw();
      const isPassing =
        error instanceof MedplumFailure &&
        (error.kind === "ambiguous" || error.kind === "unavailable");
      if (!isPassing || attempt === ATTEMPTS) {
        const reason = error instanceof Error ? error.message : "unknown";
        throw new ImportRefused(`Step ${key} was not carried out: ${reason}`, { cause: error });
      }
    }
  }
}

export async function carryOutUnits(
  connection: MedplumConnection,
  move: Move,
  units: readonly Unit[],
  tell: (line: string) => void,
): Promise<void> {
  for (const { name, steps } of units) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const plan = await steps(move);
    let known = 0;
    for (const [index, step] of plan.entries()) {
      const outcome = await carryOut(connection, move, `${name}/${index + 1}`, step);
      if (outcome === "known") known += 1;
    }
    tell(`${name}: ${plan.length} steps${known === 0 ? "" : `, ${known} done before`}`);
  }
}

export async function markCompared(
  connection: MedplumConnection,
  move: Move,
  isEqual: boolean,
): Promise<void> {
  const revision = await openRevision(move.reader, move.source);
  if ((instantIn(revision, "import-verified-at") !== null) === isEqual) return;
  const key = `${isEqual ? VERIFIED : DISPUTED}/${stringIn(revision, "nonce") ?? ""}`;
  await carryOut(connection, move, key, () => undefined);
}

export const inSteps = <Item>(items: readonly Item[], size: number): readonly (readonly Item[])[] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

export const batched = <Item>(
  items: readonly Item[],
  size: number,
  write: (tx: Transaction, item: Item) => void,
): readonly Step[] =>
  inSteps(items, size).map((batch): Step => (tx) => {
    for (const item of batch) write(tx, item);
  });

export function requireById<Item extends { readonly id: string }>(
  items: readonly Item[],
  id: string,
): Item {
  const item = items.find((one) => one.id === id);
  if (item === undefined) throw new MedplumFailure("integrity");
  return item;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const inTimeOrder =
  <Item>(at: (item: Item) => string, id: (item: Item) => string) =>
  (a: Item, b: Item) =>
    byText(at(a), at(b)) || byText(id(a), id(b));

export const jsonObjects = (value: Json | undefined): readonly JsonObject[] =>
  (asJsonArray(value) ?? []).map((item) => asJsonObject(item) ?? {});

export function auditIdsBy(
  rows: readonly Row<"audit_log">[],
  entity: string,
): (entityId: string, version: number) => string | null {
  const byChange = new Map(
    rows.flatMap((row) =>
      row.entity === entity && row.entity_id !== null && typeof row.detail.version === "number"
        ? [[`${row.entity_id}/${row.detail.version}`, row.id] as const]
        : [],
    ),
  );
  const find = (entityId: string, version: number): string | null =>
    byChange.get(`${entityId}/${version}`) ?? null;
  return find;
}

type Kept = Appointment | DocumentReference | Patient;

interface Lineage<Item extends Kept> {
  readonly formerId: string;
  readonly first: (tx: Transaction) => string;
  readonly later: readonly ((tx: Transaction, current: Stored<Item>) => void)[];
}

export function inGenerations<Item extends Kept>(
  type: Item["resourceType"],
  lineages: readonly Lineage<Item>[],
  {
    read,
    ids,
    size,
  }: {
    readonly read: (ids: readonly string[]) => Promise<readonly Stored<Item>[]>;
    readonly ids: Crosswalk;
    readonly size: number;
  },
): readonly Step[] {
  const begin = batched(lineages, size, (tx, { formerId, first }) => {
    ids.promise(type, formerId, first(tx));
  });
  const longest = Math.max(0, ...lineages.map(({ later }) => later.length));
  const go = Array.from({ length: longest }, (_, place) =>
    inSteps(
      lineages.flatMap(({ formerId, later }) => {
        const write = later.at(place);
        return write === undefined ? [] : [{ formerId, write }];
      }),
      size,
    ).map((members): Step => async (tx) => {
      const records = await read(members.map(({ formerId }) => ids.get(type, formerId)));
      const byId = new Map(records.map((record) => [record.id, record]));
      for (const { formerId, write } of members) {
        const current = byId.get(ids.get(type, formerId));
        if (current === undefined) throw new MedplumFailure("integrity");
        write(tx, current);
      }
    }),
  );
  return [...begin, ...go.flat()];
}
