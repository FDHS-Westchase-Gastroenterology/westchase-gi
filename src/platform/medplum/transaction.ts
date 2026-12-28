import "server-only";

import { randomUUID } from "node:crypto";

import type { MedplumConnection } from "./connection";
import { MedplumFailure, writeFailure } from "./failure";
import { hasResourceType, isStored } from "./fhir";
import type { Bundle, BundleEntry, Extension, ResourceOf, ResourceType, Stored } from "./fhir";
import { extensionUrl } from "./names";
import { toForm } from "./search";
import type { SearchParams } from "./search";

/* One synchronous FHIR transaction: every entry commits or none does. Only concrete records are
   written, each change names the version it was decided from, and a new record is known inside the
   bundle by its own `urn:uuid:` until the server answers with its id. */

/** The pinned server refuses a transaction that updates more records than this. */
export const MAX_UPDATES = 50;
/** No supported command comes near this; one that does was planned wrong. */
export const MAX_ENTRIES = 250;

/** What a guarded command may write. Everything else is refused before it is sent. */
export const WRITABLE = [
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

type WritableType = (typeof WRITABLE)[number];
export type Writable = ResourceOf<WritableType>;

/** Evidence: written once with its command, never changed by a later one. */
const isEvidence = (type: WritableType) => type === "AuditEvent" || type === "Provenance";

/** A record this transaction creates. Its id is the bundle's until the commit gives it one. */
export type Draft<Type extends WritableType = WritableType> = ResourceOf<Type> & {
  readonly id?: undefined;
};

export type Reservation = Stored<ResourceOf<"Slot">>;

export interface CommittedRecord {
  readonly resourceType: ResourceType;
  readonly id: string;
  readonly versionId: string;
}

/** What the server confirmed, looked up by the reference the plan used. */
export type Committed = ReadonlyMap<string, CommittedRecord>;

const etag = (versionId: string) => `W/"${versionId}"`;

const localReference = /^urn:uuid:[0-9a-f-]{36}$/u;
export const isLocal = (reference: string) => localReference.test(reference);

export class Transaction {
  /** The mark every record this transaction writes carries, which ties it to its receipt. */
  readonly changeId: string;
  readonly #entries: BundleEntry[] = [];
  /** The reference the plan used for each entry, in the order of the entries. */
  readonly #references: string[] = [];
  readonly #touched = new Set<string>();

  constructor(changeId: string = randomUUID()) {
    this.changeId = changeId;
  }

  get size(): number {
    return this.#entries.length;
  }

  /** Whether a reference is one this transaction handed out or already writes. */
  owns(reference: string): boolean {
    return this.#touched.has(reference);
  }

  /** What this transaction does so far, for its receipt: each record and the version it replaces. */
  effects(): readonly { readonly reference: string; readonly priorVersion: string | null }[] {
    return this.#entries.map(({ request }, index) => ({
      reference: this.#references[index],
      priorVersion: /^W\/"(.+)"$/u.exec(request?.ifMatch ?? "")?.[1] ?? null,
    }));
  }

  /** The extensions of a record as this transaction writes them, with its own mark. */
  #marks(resource: Writable): Extension[] {
    const url = extensionUrl("change");
    const kept = resource.extension?.filter((extension) => extension.url !== url) ?? [];
    return [...kept, { url, valueString: this.changeId }];
  }

  #add(reference: string, entry: BundleEntry): void {
    const type = entry.request?.url.split("/").at(0);
    if (!WRITABLE.some((writable) => writable === type)) {
      throw new TypeError(`A command may not write ${type ?? "an unnamed type"}`);
    }
    if (this.#touched.has(reference)) throw new TypeError("A command writes each record once");
    this.#touched.add(reference);
    this.#references.push(reference);
    this.#entries.push(entry);
  }

  /**
   * Adds a new record and returns the reference that other entries use for it. With `unless`, a
   * search, a record it already finds stays as it is and nothing is added.
   */
  create(resource: Draft, unless?: SearchParams): string {
    const reference = `urn:uuid:${randomUUID()}`;
    this.#add(reference, {
      fullUrl: reference,
      request: {
        method: "POST",
        url: resource.resourceType,
        ...(unless === undefined ? {} : { ifNoneExist: toForm(unless).toString() }),
      },
      resource: { ...resource, extension: this.#marks(resource) },
    });
    return reference;
  }

  /** Replaces a record, on condition that it is still the version this was decided from. */
  update<Record extends Writable>(current: Stored<Record>, next: Record): string {
    if (isEvidence(current.resourceType)) throw new TypeError("Evidence is never rewritten");
    const reference = `${current.resourceType}/${current.id}`;
    this.#add(reference, {
      fullUrl: reference,
      request: { method: "PUT", url: reference, ifMatch: etag(current.meta.versionId) },
      resource: {
        ...next,
        id: current.id,
        // The server keeps its own metadata; only a profile is this app's to state.
        meta: next.meta?.profile === undefined ? undefined : { profile: next.meta.profile },
        extension: this.#marks(next),
      },
    });
    return reference;
  }

  /** Takes a slot off the calendar. Nothing else is ever deleted by a command. */
  release(slot: Reservation): void {
    const reference = `Slot/${slot.id}`;
    this.#add(reference, {
      request: { method: "DELETE", url: reference, ifMatch: etag(slot.meta.versionId) },
    });
  }

  bundle(): Bundle {
    const updates = this.#entries.filter((entry) => entry.request?.method === "PUT").length;
    if (updates > MAX_UPDATES || this.#entries.length > MAX_ENTRIES) {
      throw new TransactionTooLarge(updates, this.#entries.length);
    }
    return { resourceType: "Bundle", type: "transaction", entry: [...this.#entries] };
  }

  /** Sends the transaction once and proves from the answer that every entry was applied. */
  async commit(connection: MedplumConnection): Promise<Committed> {
    const bundle = this.bundle();
    let body: unknown;
    try {
      body = await connection.postBundle(bundle);
    } catch (error) {
      throw writeFailure(error);
    }
    return this.#verified(body);
  }

  #verified(body: unknown): Committed {
    // A server without transactions answers in the same words after applying part of the bundle.
    if (
      !hasResourceType(body, "Bundle") ||
      body.type !== "transaction-response" ||
      body.entry?.length !== this.#entries.length
    ) {
      throw new MedplumFailure("ambiguous");
    }
    const committed = new Map<string, CommittedRecord>();
    for (const [index, answer] of body.entry.entries()) {
      const status = answer.response?.status ?? "";
      if (!/^2\d\d/u.test(status)) throw new MedplumFailure("integrity");
      const { resource } = answer;
      if (this.#entries[index].request?.method === "DELETE") continue;
      if (
        resource === undefined ||
        !isStored(resource) ||
        resource.resourceType !== this.#entries[index].resource?.resourceType
      ) {
        throw new MedplumFailure("ambiguous");
      }
      committed.set(this.#references[index], {
        resourceType: resource.resourceType,
        id: resource.id,
        versionId: resource.meta.versionId,
      });
    }
    return committed;
  }
}

/** A supported command must fit in one transaction; one that does not is never split. */
export class TransactionTooLarge extends Error {
  override readonly name = "TransactionTooLarge";

  constructor(updates: number, entries: number) {
    super(`A command needs ${updates} updates and ${entries} entries, more than one commit holds`);
  }
}
