import { MedplumFailure } from "@/platform/medplum/failure";
import type { Appointment, DocumentReference, Patient, Stored } from "@/platform/medplum/fhir";
import type { Transaction } from "@/platform/medplum/transaction";

import type { Crosswalk } from "./crosswalk";
import { inSteps } from "./engine";
import type { Step } from "./engine";

/* Records whose earlier versions are part of what staff see and of what Undo needs. The server
   keeps the history itself, so they are written again version by version. */

type Kept = Appointment | DocumentReference | Patient;

/** One record, as the writes that make its versions, oldest first. */
export interface Lineage<Item extends Kept> {
  readonly formerId: string;
  /** Creates the record and returns its reference. */
  readonly first: (tx: Transaction) => string;
  readonly later: readonly ((tx: Transaction, current: Stored<Item>) => void)[];
}

/**
 * The steps that write these records: the first version of all of them, in the order given, then
 * the second of those that have one, and so on. No step writes the same record twice.
 */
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
    /** How many records one step writes. */
    readonly size: number;
  },
): readonly Step[] {
  const begin = inSteps(lineages, size).map((members): Step => (tx) => {
    for (const { formerId, first } of members) ids.promise(type, formerId, first(tx));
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
