import "server-only";

import type { MedplumConnection } from "./connection";
import { isMissing, MedplumFailure, readFailure } from "./failure";
import { hasResourceType, isStored } from "./fhir";
import type { Bundle, Resource, ResourceOf, ResourceType, Stored } from "./fhir";

/* Reads. Every one is a POST search or an immutable history row. A read by id is a search too:
   the server answers `GET <type>/<id>` from a cache that a commit updates one record at a time,
   and answers a search from the database, which a commit changes all at once. */

/** The largest page the server gives. */
const PAGE_SIZE = 1000;
/** A read that would need more pages than this is a bug or a runaway import, not a page of work. */
const MAX_PAGES = 50;

type SearchValue = string | readonly string[];
/** Search parameters. An array repeats the parameter, which FHIR reads as "and". */
export type SearchParams = Readonly<Record<string, SearchValue>>;

interface Found<Type extends ResourceType> {
  readonly matches: readonly Stored<ResourceOf<Type>>[];
  /** What `_include` and `_revinclude` added, once each. */
  readonly included: readonly Stored<ResourceOf<ResourceType>>[];
}

interface OpenStartsQuery {
  readonly serviceId: string;
  readonly scheduleIds: readonly string[];
  readonly from: number;
  readonly until: number;
  /** A visit whose own time counts as free, because it is the one being moved. */
  readonly ignoredAppointmentId?: string | null;
}

/** Search parameters as they are sent. */
export function toForm(params: SearchParams): URLSearchParams {
  const form = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    for (const one of typeof value === "string" ? [value] : value) form.append(name, one);
  }
  return form;
}

/** Escapes a value that may hold FHIR's own separators, so it can only match itself. */
export const literal = (value: string) => value.replaceAll(/[\\|$,]/gu, String.raw`\$&`);

export const token = (system: string, code: string) => `${system}|${literal(code)}`;

/** For a `_filter`: records whose parameter has one of these values, which need no escaping. */
export const oneOf = (parameter: string, values: readonly string[]) =>
  `${parameter} eq "${values.join(",")}"`;

/** For a `_filter`: records that meet any of these conditions, or all of them. */
export const anyOf = (conditions: readonly string[]) => `(${conditions.join(" or ")})`;
export const allOf = (conditions: readonly string[]) => `(${conditions.join(" and ")})`;

/** Where the next page starts, read from the server's link and never followed as a URL. */
function continuation(bundle: Bundle): Readonly<Record<string, string>> | null {
  const next = bundle.link?.find((link) => link.relation === "next")?.url;
  if (next === undefined) return null;
  const query = new URL(next, "https://continuation.invalid").searchParams;
  const cursor = query.get("_cursor");
  if (cursor !== null) return { _cursor: cursor };
  const offset = query.get("_offset");
  if (offset !== null) return { _offset: offset };
  throw new MedplumFailure("unavailable");
}

const storedOf = <Type extends ResourceType>(
  value: unknown,
  resourceType: Type,
): Stored<ResourceOf<Type>> => {
  if (!hasResourceType(value, resourceType) || !isStored(value)) {
    throw new MedplumFailure("unavailable");
  }
  return value;
};

/** What one identity may read. */
export class FhirReader {
  readonly #connection: MedplumConnection;

  constructor(connection: MedplumConnection) {
    this.#connection = connection;
  }

  async #page(resourceType: ResourceType, params: SearchParams): Promise<Bundle> {
    try {
      const bundle = await this.#connection.postSearch(resourceType, toForm(params));
      if (bundle.type !== "searchset") throw new MedplumFailure("unavailable");
      // An `outcome` entry says the server could not answer all of it.
      if (bundle.entry?.some((entry) => entry.search?.mode === "outcome") === true) {
        throw new MedplumFailure("unavailable");
      }
      return bundle;
    } catch (error) {
      throw readFailure(error);
    }
  }

  /** Every match, across pages, or a failure. Never part of an answer presented as all of it. */
  async all<Type extends ResourceType>(
    resourceType: Type,
    params: SearchParams = {},
  ): Promise<Found<Type>> {
    const matches = new Map<string, Stored<ResourceOf<Type>>>();
    const included = new Map<string, Stored<ResourceOf<ResourceType>>>();
    const base: SearchParams = {
      ...params,
      _count: String(PAGE_SIZE),
      _sort: "_lastUpdated",
    };
    let next: Readonly<Record<string, string>> | null = {};
    for (let page = 0; next !== null; page += 1) {
      if (page === MAX_PAGES) throw new MedplumFailure("unavailable");
      // Each page's start comes from the page before it.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const bundle: Bundle = await this.#page(resourceType, { ...base, ...next });
      for (const entry of bundle.entry ?? []) {
        const { resource } = entry;
        if (resource === undefined || !isStored(resource)) throw new MedplumFailure("unavailable");
        if (entry.search?.mode === "include") {
          included.set(`${resource.resourceType}/${resource.id}`, resource);
        } else {
          const match = storedOf(resource, resourceType);
          matches.set(match.id, match);
        }
      }
      next = continuation(bundle);
    }
    return { matches: [...matches.values()], included: [...included.values()] };
  }

  /** The first matches in the order asked for, and how many there are in all. */
  async some<Type extends ResourceType>(
    resourceType: Type,
    params: SearchParams,
    { count, offset = 0 }: { readonly count: number; readonly offset?: number },
  ): Promise<Found<Type> & { readonly total: number }> {
    const bundle = await this.#page(resourceType, {
      ...params,
      _count: String(count),
      _offset: String(offset),
      _total: "accurate",
    });
    if (bundle.total === undefined) throw new MedplumFailure("unavailable");
    const entries = bundle.entry ?? [];
    return {
      total: bundle.total,
      matches: entries
        .filter((entry) => entry.search?.mode !== "include")
        .map((entry) => storedOf(entry.resource, resourceType)),
      included: entries.flatMap(({ resource, search }) =>
        search?.mode === "include" && resource !== undefined && isStored(resource)
          ? [resource]
          : [],
      ),
    };
  }

  /** The first matches in the order asked for, when nobody asks how many there are in all. */
  async first<Type extends ResourceType>(
    resourceType: Type,
    params: SearchParams,
    count: number,
  ): Promise<readonly Stored<ResourceOf<Type>>[]> {
    const bundle = await this.#page(resourceType, { ...params, _count: String(count) });
    return (bundle.entry ?? []).map((entry) => storedOf(entry.resource, resourceType));
  }

  /** The one record with this id, or null when it is missing or not this caller's to see. */
  async read<Type extends ResourceType>(
    resourceType: Type,
    id: string,
  ): Promise<Stored<ResourceOf<Type>> | null> {
    const records = await this.many(resourceType, [id]);
    return records.at(0) ?? null;
  }

  /** The records matching these values of `param`, queried in batches. */
  async batched<Type extends ResourceType>(
    resourceType: Type,
    values: readonly string[],
    param: string,
    extra: SearchParams = {},
    batchSize = 200,
  ): Promise<readonly Stored<ResourceOf<Type>>[]> {
    const unique = [...new Set(values)];
    const batches: string[][] = [];
    for (let start = 0; start < unique.length; start += batchSize) {
      batches.push(unique.slice(start, start + batchSize));
    }
    const pages = await Promise.all(
      batches.map(async (batch) => this.all(resourceType, { ...extra, [param]: batch.join(",") })),
    );
    const seen = new Map<string, Stored<ResourceOf<Type>>>();
    for (const page of pages) {
      for (const record of page.matches) seen.set(record.id, record);
    }
    return [...seen.values()];
  }

  /** The records with these ids, in no particular order; an id without a record is left out. */
  async many<Type extends ResourceType>(
    resourceType: Type,
    ids: readonly string[],
  ): Promise<readonly Stored<ResourceOf<Type>>[]> {
    return this.batched(
      resourceType,
      ids.filter((id) => /^[A-Za-z0-9.-]{1,64}$/u.test(id)),
      "_id",
    );
  }

  /** The single match of a search that can have only one. Two are an incident, not a choice. */
  async only<Type extends ResourceType>(
    resourceType: Type,
    params: SearchParams,
  ): Promise<Stored<ResourceOf<Type>> | null> {
    const { matches } = await this.some(resourceType, params, { count: 2 });
    if (matches.length > 1) throw new MedplumFailure("integrity");
    return matches.at(0) ?? null;
  }

  /**
   * The version of a record that first carried a mark, or null. The mark is an extension's text; a
   * later version that something else wrote may still carry it.
   */
  async versionWith(
    reference: string,
    { url, valueString }: { readonly url: string; readonly valueString: string },
  ): Promise<string | null> {
    const [resourceType, id] = reference.split("/");
    let found: string | null = null;
    for (const resource of await this.#versions(resourceType, id)) {
      const marked =
        "extension" in resource &&
        resource.extension?.some(
          (extension) => extension.url === url && extension.valueString === valueString,
        ) === true;
      if (marked) found = resource.meta.versionId;
      else if (found !== null) break;
    }
    return found;
  }

  /** Every version of a record, newest first; deleted versions carry no content and are skipped. */
  async history<Type extends ResourceType>(
    resourceType: Type,
    id: string,
  ): Promise<readonly Stored<ResourceOf<Type>>[]> {
    const versions = await this.#versions(resourceType, id);
    return versions.map((version) => storedOf(version, resourceType));
  }

  async #versions(resourceType: string, id: string): Promise<readonly Stored<Resource>[]> {
    const versions: Stored<Resource>[] = [];
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      // Each page's start depends on how many versions the last one held.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const bundle = await this.#historyPage(resourceType, id, offset);
      const entries = bundle.entry ?? [];
      for (const { resource } of entries) {
        if (resource === undefined) continue;
        if (!isStored(resource)) throw new MedplumFailure("integrity");
        versions.push(resource);
      }
      offset += entries.length;
      if (entries.length === 0 || offset >= (bundle.total ?? offset)) return versions;
    }
    throw new MedplumFailure("unavailable");
  }

  async #historyPage(resourceType: string, id: string, offset: number): Promise<Bundle> {
    try {
      const query = `_count=${PAGE_SIZE}&_offset=${offset}`;
      const body = await this.#connection.getFhir(
        `${resourceType}/${encodeURIComponent(id)}/_history?${query}`,
      );
      if (!hasResourceType(body, "Bundle")) throw new MedplumFailure("unavailable");
      return body;
    } catch (error) {
      if (isMissing(error)) return { resourceType: "Bundle", type: "history", total: 0 };
      throw readFailure(error);
    }
  }

  /**
   * When a service can start, as Medplum's own `$find` works it out from the schedules given: only
   * times free on every one of them. A full page may have left later starts out.
   */
  async openStarts({
    serviceId,
    scheduleIds,
    from,
    until,
    ignoredAppointmentId = null,
  }: OpenStartsQuery): Promise<{
    readonly starts: readonly number[];
    readonly isFull: boolean;
  }> {
    const query = new URLSearchParams({
      start: new Date(from).toISOString(),
      end: new Date(until).toISOString(),
      "service-type-reference": `HealthcareService/${serviceId}`,
      _count: String(PAGE_SIZE),
    });
    for (const id of scheduleIds) query.append("schedule", `Schedule/${id}`);
    if (ignoredAppointmentId !== null) {
      query.set("ignore-appointment", `Appointment/${ignoredAppointmentId}`);
    }
    try {
      const body = await this.#connection.getFhir(`Appointment/$find?${query.toString()}`);
      if (!hasResourceType(body, "Bundle")) throw new MedplumFailure("unavailable");
      const starts = (body.entry ?? []).map(({ resource }) => {
        const start = resource?.resourceType === "Appointment" ? resource.start : undefined;
        if (start === undefined) throw new MedplumFailure("unavailable");
        return Date.parse(start);
      });
      return { starts, isFull: starts.length >= PAGE_SIZE };
    } catch (error) {
      throw readFailure(error);
    }
  }

  /** One exact version of a record, or null when it is missing or not this caller's to see. */
  async version<Type extends ResourceType>(
    resourceType: Type,
    id: string,
    versionId: string,
  ): Promise<Stored<ResourceOf<Type>> | null> {
    try {
      const body = await this.#connection.getFhir(
        `${resourceType}/${encodeURIComponent(id)}/_history/${encodeURIComponent(versionId)}`,
      );
      return storedOf(body, resourceType);
    } catch (error) {
      if (isMissing(error)) return null;
      throw readFailure(error);
    }
  }
}

/** Slices a newest-first list after a cursor key; returns null when the cursor is unknown. */
export function paginateBefore<Item>(
  newest: readonly Item[],
  keyOf: (item: Item) => string,
  before: string | null,
  pageSize: number,
): {
  readonly items: readonly Item[];
  readonly total: number;
  readonly next: string | null;
} | null {
  const seen = before === null ? -1 : newest.findIndex((item) => keyOf(item) === before);
  if (before !== null && seen === -1) return null;
  const page = newest.slice(seen + 1, seen + 1 + pageSize);
  const more = seen + 1 + page.length < newest.length;
  const last = page.at(-1);
  return {
    items: page,
    total: newest.length,
    next: more && last !== undefined ? keyOf(last) : null,
  };
}
