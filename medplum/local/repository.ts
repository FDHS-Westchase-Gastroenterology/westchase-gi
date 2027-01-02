import { randomUUID } from "node:crypto";

import {
  accessPolicySupportsInteraction,
  badRequest,
  deepEquals,
  DEFAULT_SEARCH_COUNT,
  evalFhirPath,
  evalFhirPathTyped,
  FhirFilterComparison,
  FhirFilterConnective,
  forbidden,
  getSearchParameter,
  matchesSearchRequest,
  notFound,
  OperationOutcomeError,
  Operator,
  parseFilterParameter,
  parseSearchRequest,
  satisfiedAccessPolicy,
  subsetResource,
  toJsBoolean,
  toTypedValue,
  validateResource,
} from "@medplum/core";
import type {
  AccessPolicyInteraction,
  FhirFilterExpression,
  SearchRequest,
  SortRule,
  WithId,
} from "@medplum/core";
import { MemoryRepository } from "@medplum/fhir-router";
import type {
  CreateResourceOptions,
  DeleteResourceOptions,
  UpdateResourceOptions,
} from "@medplum/fhir-router";
import type {
  AccessPolicy,
  AccessPolicyResource,
  Bundle,
  BundleEntry,
  Resource,
} from "@medplum/fhirtypes";

import { checkVocabulary, loadDefinitions, profileOf } from "./definitions";

/* Medplum's own in-memory repository, made to keep the promises this app is built on. The
   original applies a transaction entry by entry and leaves what it applied when one fails, forgets
   deleted records, and lets anyone write anything. Here a transaction commits as a whole, one at a
   time, against a copy nobody else can see; writes are validated; and an access policy decides, as
   on the server, what an identity finds and changes. */

export interface Deletion {
  readonly versionId: string;
  readonly at: string;
}

function replace<Value>(target: Map<string, Value>, source: ReadonlyMap<string, Value>): void {
  target.clear();
  for (const [key, value] of source) target.set(key, value);
}

const CONTACTS: ReadonlySet<string> = new Set(["phone", "email"]);

/** Whether part of a phone number or address is on a record, which the original cannot search. */
function hasContact(resource: Resource, system: string, part: string): boolean {
  const contacts = "telecom" in resource ? resource.telecom : undefined;
  return (
    Array.isArray(contacts) &&
    contacts.some(
      (contact) =>
        contact.system === system &&
        contact.value?.toLowerCase().includes(part.toLowerCase()) === true,
    )
  );
}

/** Whether a record meets a `_filter`, which the original passes over. */
function meets(resource: Resource, filter: FhirFilterExpression): boolean {
  if (filter instanceof FhirFilterComparison) {
    const { path: code, operator, value } = filter;
    // On the server an exact comparison of a token or a reference takes a list like any other.
    const plain = operator === Operator.EXACT ? Operator.EQUALS : operator;
    return matchesSearchRequest(resource, {
      resourceType: resource.resourceType,
      filters: [{ code, operator: plain, value }],
    });
  }
  if (filter instanceof FhirFilterConnective) {
    const sides = [filter.left, filter.right];
    return filter.keyword === "and"
      ? sides.every((side) => meets(resource, side))
      : sides.some((side) => meets(resource, side));
  }
  return !meets(resource, filter.child);
}

/** The order the server gives for several rules; the original lets the last one win. */
function compareBy(rules: readonly SortRule[], a: Resource, b: Resource): number {
  const valueOf = (resource: Resource, code: string) => {
    if (code === "_id") return resource.id ?? "";
    const expression = getSearchParameter(resource.resourceType, code)?.expression;
    if (expression === undefined) {
      throw new OperationOutcomeError(badRequest(`Unknown search parameter: ${code}`));
    }
    return JSON.stringify(evalFhirPath(expression, resource));
  };
  for (const { code, descending } of rules) {
    const [left, right] = [valueOf(a, code), valueOf(b, code)];
    if (left !== right) return left < right === (descending === true) ? 1 : -1;
  }
  return 0;
}

/** Everything stored. Repositories for different identities share one. */
export class LocalStore {
  readonly resources = new Map<string, Map<string, Resource>>();
  readonly history = new Map<string, Map<string, Resource[]>>();
  readonly deletions = new Map<string, Deletion>();
  /** Settles when the last write that was started is done; a write waits for the one before. */
  turn: Promise<unknown> = Promise.resolve();

  copy(): LocalStore {
    const copy = new LocalStore();
    for (const [type, records] of this.resources) copy.resources.set(type, new Map(records));
    for (const [type, records] of this.history) {
      copy.history.set(type, new Map([...records].map(([id, rows]) => [id, [...rows]])));
    }
    replace(copy.deletions, this.deletions);
    return copy;
  }

  /** Takes over what a finished transaction left in its copy, all at once. */
  become(next: LocalStore): void {
    replace(this.resources, next.resources);
    replace(this.history, next.history);
    replace(this.deletions, next.deletions);
  }
}

const refused = () => new OperationOutcomeError(forbidden);

/** Checks a record as the server does, against the practice's profile where that applies. */
function conforming<T extends Resource>(resource: T, held: boolean): T {
  validateResource(resource);
  checkVocabulary(resource);
  const profile = profileOf(resource.resourceType);
  if (!held || profile === undefined) return resource;
  validateResource(resource, { profile });
  return { ...resource, meta: { ...resource.meta, profile: [profile.url] } };
}

/** What the server puts on whatever an identity writes: the record it signs in as, and the
 * project it works in. */
interface Origin {
  readonly author: string;
  readonly project: string;
}

/** The store as one identity sees it. Every request makes its own. */
export class LocalRepository extends MemoryRepository {
  readonly #shared: LocalStore;
  readonly #policy: AccessPolicy | undefined;
  readonly #origin: Origin;
  /** The shared store, or this repository's own copy of it while its transaction runs. */
  #store: LocalStore;

  /** `policy` is what the identity may do; without one it may do everything. */
  constructor(store: LocalStore, origin: Origin, policy?: AccessPolicy) {
    super();
    loadDefinitions();
    this.#origin = origin;
    this.#shared = store;
    this.#store = store;
    this.#policy = policy;
    this.#use(store);
  }

  /** The parent keeps its records in two private maps, which are replaced by the store's. */
  #use(store: LocalStore): void {
    this.#store = store;
    Reflect.set(this, "resources", store.resources);
    Reflect.set(this, "history", store.history);
  }

  override generateId(): string {
    return randomUUID();
  }

  override async withTransaction<Result>(work: (repo: this) => Promise<Result>): Promise<Result> {
    if (this.#store !== this.#shared) return work(this);
    const run = this.#shared.turn.then(async () => {
      this.#use(this.#shared.copy());
      try {
        const result = await work(this);
        this.#shared.become(this.#store);
        return result;
      } finally {
        this.#use(this.#shared);
      }
    });
    this.#shared.turn = run.catch(() => undefined);
    return run;
  }

  /**
   * The project holds everybody who works in it to its profiles. Its administrator, who comes from
   * outside, is held to one only by a record that names it.
   */
  #isHeld(resource: Resource): boolean {
    return this.#policy !== undefined || resource.meta?.profile !== undefined;
  }

  #signed<T extends Resource>(resource: T): T {
    const { author, project } = this.#origin;
    return { ...resource, meta: { ...resource.meta, author: { reference: author }, project } };
  }

  #allowing(interaction: AccessPolicyInteraction, resource: Resource): AccessPolicyResource {
    const policy = satisfiedAccessPolicy(resource, interaction, this.#policy);
    if (policy === undefined) throw refused();
    return policy;
  }

  /** Takes out what the policy hides, from a copy that is on its way to the caller. */
  #uncover<T extends Resource>(resource: T): T {
    const entry = satisfiedAccessPolicy(resource, "read", this.#policy);
    for (const field of entry?.hiddenFields ?? []) Reflect.deleteProperty(resource, field);
    return resource;
  }

  #mayFind(resource: Resource): boolean {
    return satisfiedAccessPolicy(resource, "search", this.#policy) !== undefined;
  }

  /** The server's own rule: every constraint of the entry that allows the write must hold. */
  #constrained(policy: AccessPolicyResource, before: Resource | undefined, after: Resource): void {
    const variables = {
      "%after": toTypedValue(after),
      // A new record has a `before` too, as on the server: one without any elements.
      "%before": { type: before?.resourceType ?? "undefined", value: before },
    };
    const holds = (policy.writeConstraint ?? []).every(({ expression }) =>
      toJsBoolean(evalFhirPathTyped(expression ?? "false", [toTypedValue(after)], variables)),
    );
    if (!holds) throw refused();
  }

  override async createResource<T extends Resource>(
    resource: T,
    options?: CreateResourceOptions,
    replaces = false,
  ): Promise<WithId<T>> {
    return this.withTransaction(async () => {
      const keepsId = options?.assignedId === true || replaces;
      const named = conforming(
        keepsId ? resource : { ...resource, id: this.generateId() },
        this.#isHeld(resource),
      );
      if (!replaces) this.#constrained(this.#allowing("create", named), undefined, named);
      return super.createResource(this.#signed(named), options, replaces);
    });
  }

  override async updateResource<T extends Resource>(
    next: T,
    options?: UpdateResourceOptions,
  ): Promise<WithId<T>> {
    return this.withTransaction(async () => {
      const { id = "", resourceType } = next;
      const before = this.#store.resources.get(resourceType)?.get(id);
      // Only a server administrator may choose the id of a new record.
      if (before === undefined) throw new OperationOutcomeError(notFound);
      this.#allowing("update", before);
      const policy = this.#allowing("update", next);
      const current = options?.ifMatch === undefined || options.ifMatch === before.meta?.versionId;
      // One that comes too late is told so before it is told that it may not.
      if (!current) return super.updateResource(next, options);
      const resource = conforming(next, this.#isHeld(next));
      this.#constrained(policy, before, resource);
      // An update that changes nothing makes no new version.
      if (deepEquals(before, { ...resource, meta: { ...before.meta, ...resource.meta } })) {
        return this.readResource<WithId<T>>(resourceType, id);
      }
      return super.updateResource(this.#signed(resource), options);
    });
  }

  override async deleteResource(
    resourceType: string,
    id: string,
    options?: DeleteResourceOptions,
  ): Promise<void> {
    await this.withTransaction(async () => {
      const before = this.#store.resources.get(resourceType)?.get(id);
      if (before !== undefined) this.#allowing("delete", before);
      await super.deleteResource(resourceType, id, options);
      const deletion = { versionId: this.generateId(), at: new Date().toISOString() };
      this.#store.deletions.set(`${resourceType}/${id}`, deletion);
    });
  }

  override async readResource<T extends Resource>(resourceType: string, id: string): Promise<T> {
    const resource = await super.readResource<T>(resourceType, id);
    // A record outside the policy looks like one that does not exist.
    if (satisfiedAccessPolicy(resource, "read", this.#policy) === undefined) {
      throw new OperationOutcomeError(notFound);
    }
    return this.#uncover(resource);
  }

  #versions(resourceType: string, id: string): readonly Resource[] {
    const rows = this.#store.history.get(resourceType)?.get(id) ?? [];
    const latest = rows.at(-1);
    if (latest === undefined) throw new OperationOutcomeError(notFound);
    this.#allowing("history", latest);
    return rows;
  }

  override async readHistory<T extends Resource>(
    resourceType: string,
    id: string,
    { limit = 100, offset = 0 }: { limit?: number; offset?: number } = {},
  ): Promise<Bundle<T>> {
    const deletion = this.#store.deletions.get(`${resourceType}/${id}`);
    const entries = this.#versions(resourceType, id)
      .filter((version): version is T => version.resourceType === resourceType)
      .toReversed()
      .map((resource): BundleEntry<T> => ({ resource: structuredClone(resource) }));
    if (deletion !== undefined) {
      entries.unshift({ response: { status: "410", lastModified: deletion.at } });
    }
    return Promise.resolve({
      resourceType: "Bundle",
      type: "history",
      total: entries.length,
      entry: entries.slice(offset, offset + limit),
    });
  }

  override async readVersion<T extends Resource>(
    resourceType: string,
    id: string,
    versionId: string,
  ): Promise<T> {
    const version = this.#versions(resourceType, id).find(
      (row): row is T => row.resourceType === resourceType && row.meta?.versionId === versionId,
    );
    if (version === undefined) throw new OperationOutcomeError(notFound);
    return Promise.resolve(structuredClone(version));
  }

  override async search<T extends Resource>(request: SearchRequest<T>): Promise<Bundle<WithId<T>>> {
    const policy = this.#policy;
    if (
      policy !== undefined &&
      !accessPolicySupportsInteraction(policy, "search", request.resourceType)
    ) {
      throw refused();
    }
    const { count = DEFAULT_SEARCH_COUNT, offset = 0 } = request;
    if (count > 1000) throw new OperationOutcomeError(badRequest("Search count is too large"));
    const { filters: asked = [], sortRules = [] } = request;
    // There is one project here, so asking for it changes nothing.
    const filters = asked.filter(({ code }) => code !== "_project");
    const contacts = filters.filter(
      ({ code, operator }) => operator === Operator.CONTAINS && CONTACTS.has(code),
    );
    const conditions = filters.filter(({ code }) => code === "_filter");
    const parsed = conditions.map(({ value }) => parseFilterParameter(value));
    const ours = new Set([...contacts, ...conditions]);
    const everything = await super.search({
      ...request,
      filters: filters.filter((filter) => !ours.has(filter)),
      include: undefined,
      revInclude: undefined,
      count: undefined,
      offset: 0,
    });
    const matches = (everything.entry ?? []).filter(
      ({ resource }) =>
        resource !== undefined &&
        this.#mayFind(resource) &&
        contacts.every(({ code, value }) => hasContact(resource, code, value)) &&
        parsed.every((filter) => meets(resource, filter)),
    );
    if (sortRules.length > 1) {
      matches.sort((a, b) =>
        a.resource === undefined || b.resource === undefined
          ? 0
          : compareBy(sortRules, a.resource, b.resource),
      );
    }
    const page = matches.slice(offset, offset + count);
    const included = await this.#included(request, page);
    for (const { resource } of [...page, ...included]) {
      if (resource !== undefined) this.#uncover(resource);
    }
    if (request.fields !== undefined) {
      for (const { resource } of page) subsetResource(resource, request.fields);
    }
    const more = offset + count < matches.length;
    return {
      resourceType: "Bundle",
      type: "searchset",
      ...(request.total === undefined ? {} : { total: matches.length }),
      entry: [...page, ...included],
      ...(more
        ? { link: [{ relation: "next", url: `?_offset=${offset + count}&_count=${count}` }] }
        : {}),
    };
  }

  /** Every match of a query string, for whoever looks at the store from outside. */
  async searchType<Type extends Resource["resourceType"]>(
    resourceType: Type,
    query: string,
  ): Promise<readonly WithId<Extract<Resource, { resourceType: Type }>>[]> {
    const request = parseSearchRequest<Extract<Resource, { resourceType: Type }>>(
      `${resourceType}?${query}`,
    );
    const { entry = [] } = await this.search(request);
    return entry.flatMap(({ resource }) => resource ?? []);
  }

  /** What the records of one page bring with them, found by naming exactly those records. */
  async #included<T extends Resource>(
    request: SearchRequest<T>,
    page: readonly BundleEntry<WithId<T>>[],
  ): Promise<readonly BundleEntry<WithId<T>>[]> {
    const asked = request.include !== undefined || request.revInclude !== undefined;
    if (!asked || page.length === 0) return [];
    const value = page.flatMap(({ resource }) => resource?.id ?? []).join(",");
    const { entry = [] } = await super.search({
      ...request,
      filters: [{ code: "_id", operator: Operator.EQUALS, value }],
      count: undefined,
      offset: 0,
    });
    return entry.filter(
      ({ resource, search }) =>
        search?.mode === "include" && resource !== undefined && this.#mayFind(resource),
    );
  }
}
