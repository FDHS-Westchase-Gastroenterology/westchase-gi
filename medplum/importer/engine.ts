import { randomUUID } from "node:crypto";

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
import type { Basic, Extension, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER } from "@/platform/medplum/names";
import { receiptName, toReceipt } from "@/platform/medplum/receipt";
import type { CommandScope } from "@/platform/medplum/receipt";
import { readRevision } from "@/platform/medplum/revision";
import { FhirReader, token } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";

import { readManifest } from "../operator/definitions";
import type { Crosswalk } from "./crosswalk";
import type { People } from "./people";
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
  /** When this run began, for what has to be done from now on. */
  readonly now: Date;
}

/** Puts one step's records into its transaction. */
export type Step = (tx: Transaction) => Promise<void> | void;

/** One part of the move. Its steps are the same each time they are worked out from the same
 * export, which is what lets a second run know them by their numbers. */
export interface Unit {
  readonly name: string;
  readonly steps: (move: Move) => Promise<readonly Step[]> | readonly Step[];
}

/** Why an import does not begin or go on. Its message is for the operator. */
export class ImportRefused extends Error {
  override readonly name = "ImportRefused";
}

const FAMILY = "import";
const IDENTITY = "importer";
const ATTEMPTS = 4;
/** The step that says the records were compared with the export and agree. Each comparison that
 * changes this says so in a step of its own. */
const VERIFIED = "verified";
const DISPUTED = "disputed";

const scopeOf = (key: string): CommandScope => ({ family: FAMILY, actor: IDENTITY, key });

/** Something the former portal recorded, as the portal writes its own events. */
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

/** Reads the revision and makes sure that this import, and nothing else, may write now. */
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

async function isDone(reader: FhirReader, key: string): Promise<boolean> {
  const receipt = await reader.only("Basic", {
    identifier: token(IDENTIFIER.receipt, receiptName(scopeOf(key))),
  });
  return receipt !== null;
}

/** Carries out one step, or finds that an earlier run already did. */
async function carryOut(
  connection: MedplumConnection,
  { source, reader, ids }: Move,
  key: string,
  step: Step,
): Promise<"done" | "known"> {
  for (let attempt = 1; ; attempt += 1) {
    /* Read before the receipt is looked for: a step whose answer was lost can then no longer land
       beside this one, because both would replace the same revision. */
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const revision = await openRevision(reader, source);
    if (await isDone(reader, key)) {
      // The records are there under ids this run has not seen.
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

/** Carries out every step of these units that is not done yet, one after the other. */
export async function carryOutUnits(
  connection: MedplumConnection,
  move: Move,
  units: readonly Unit[],
  tell: (line: string) => void,
): Promise<void> {
  for (const { name, steps } of units) {
    // Each unit builds on the records of the ones before it.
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

/** Writes down whether the project agrees with its export. Writes can be opened only when it does. */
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

/** Cuts a list into steps of this many. */
export const inSteps = <Item>(items: readonly Item[], size: number): readonly (readonly Item[])[] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Oldest first, and by id among those of one moment. */
export const inTimeOrder =
  <Item>(at: (item: Item) => string, id: (item: Item) => string) =>
  (a: Item, b: Item) =>
    byText(at(a), at(b)) || byText(id(a), id(b));
