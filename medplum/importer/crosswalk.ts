import { identifierIn } from "@/platform/medplum/fhir";
import type { Identifier } from "@/platform/medplum/fhir";
import { IDENTIFIER } from "@/platform/medplum/names";
import type { FhirReader } from "@/platform/medplum/search";
import type { Committed } from "@/platform/medplum/transaction";

/* Which record now holds what the former portal kept under an id. The records themselves say so
   by their identifiers, so an import that was interrupted finds out again where it stands. */

/** Every type of record that keeps a former id. */
const TYPES = [
  "Appointment",
  "Basic",
  "ChargeItem",
  "DocumentReference",
  "Location",
  "Patient",
  "Practitioner",
  "Slot",
  "Task",
] as const;
export type CrosswalkType = (typeof TYPES)[number];

/** A row that names another one which is not there. */
export class MissingRecord extends Error {
  override readonly name = "MissingRecord";

  constructor(type: CrosswalkType, legacyId: string) {
    super(`Nothing was moved as ${type} ${legacyId}`);
  }
}

export const legacyId = (value: string): Identifier => ({ system: IDENTIFIER.legacy, value });

export class Crosswalk {
  readonly #settled = new Map<string, string>();
  /** What the transaction being put together creates, by the reference it uses until then. */
  readonly #promised = new Map<string, string>();

  /** Reads every former id the project knows. */
  async load(reader: FhirReader): Promise<void> {
    this.#promised.clear();
    this.#settled.clear();
    const found = await Promise.all(
      TYPES.map(async (type) =>
        reader.all(type, {
          identifier: [`${IDENTIFIER.legacy}|`, `${IDENTIFIER.provider}|`].join(),
        }),
      ),
    );
    for (const record of found.flatMap(({ matches }) => matches)) {
      const former =
        identifierIn(record.identifier, IDENTIFIER.legacy) ??
        identifierIn(record.identifier, IDENTIFIER.provider);
      if (former !== null) this.#settled.set(`${record.resourceType}/${former}`, record.id);
    }
  }

  /** Says which record of this transaction will hold a former id. */
  promise(type: CrosswalkType, former: string, reference: string): void {
    this.#promised.set(`${type}/${former}`, reference);
  }

  /** Takes over the ids the server gave to what was promised. */
  settle(committed: Committed): void {
    for (const [former, reference] of this.#promised) {
      const record = committed.get(reference);
      if (record !== undefined) this.#settled.set(former, record.id);
    }
    this.#promised.clear();
  }

  /** Forgets the promises of a transaction that was not carried out. */
  withdraw(): void {
    this.#promised.clear();
  }

  /** The id of the record that holds this now, or its reference inside this transaction. */
  find(type: CrosswalkType, former: string | null): string | null {
    if (former === null) return null;
    const name = `${type}/${former}`;
    return this.#promised.get(name) ?? this.#settled.get(name) ?? null;
  }

  get(type: CrosswalkType, former: string): string {
    const id = this.find(type, former);
    if (id === null) throw new MissingRecord(type, former);
    return id;
  }

  /** How many records of a type keep a former id. */
  count(type: CrosswalkType): number {
    return [...this.#settled.keys()].filter((name) => name.startsWith(`${type}/`)).length;
  }
}
