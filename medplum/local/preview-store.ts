import { getStatus, isResource, preconditionFailed, serverError } from "@medplum/core";
import type { AccessPolicy, OperationOutcome, Resource } from "@medplum/fhirtypes";

import { LocalStore } from "./repository";
import type { Deletion } from "./repository";
import { LocalMedplum } from "./server";

/* Durable demo store for Vercel Preview deployments. Every serverless instance starts from the
   same immutable build-time snapshot (`practice.gz`) and persists only the cumulative delta of
   creates, updates, history versions and deletions to shared storage with optimistic concurrency. */

export interface PreviewSnapshot {
  readonly projectId: string;
  readonly resources: Map<string, Map<string, Resource>>;
  readonly history: Map<string, Map<string, Resource[]>>;
  readonly deletions?: Map<string, Deletion>;
  readonly policies: Map<string, AccessPolicy>;
}

export interface StoreDelta {
  readonly version: 1;
  readonly projectId: string;
  /** Live resources created or updated since the build snapshot: type -> (id -> resource). */
  readonly upserts: Readonly<Record<string, Readonly<Record<string, Resource>>>>;
  /** Base snapshot references (`Type/id`) that have been deleted. */
  readonly removed: readonly string[];
  /** New history versions appended after the base snapshot (`Type/id` -> versions). */
  readonly appendedHistory: Readonly<Record<string, readonly Resource[]>>;
  /** Deletion tombstones recorded after the base snapshot (`Type/id` -> Deletion). */
  readonly deletions: Readonly<Record<string, Deletion>>;
}

export type DeltaReadResult =
  | { readonly kind: "empty" }
  | { readonly kind: "unchanged"; readonly etag: string }
  | { readonly kind: "loaded"; readonly delta: StoreDelta; readonly etag: string };

export type DeltaWriteResult =
  | { readonly ok: true; readonly etag: string }
  | { readonly ok: false; readonly conflict: true };

export interface PreviewPersistence {
  readonly read: (ifNoneMatch: string | null) => Promise<DeltaReadResult>;
  readonly write: (delta: StoreDelta, expectedEtag: string | null) => Promise<DeltaWriteResult>;
}

export interface PreviewRouter {
  readonly answer: (request: Request, identity: string, scope?: object) => Promise<Response>;
}

const MAX_WRITE_ATTEMPTS = 4;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isDeletion = (value: unknown): value is Deletion =>
  isRecord(value) && typeof value.versionId === "string" && typeof value.at === "string";

/** Checks a build snapshot envelope without copying thousands of FHIR records. */
export function isPreviewSnapshot(value: unknown): value is PreviewSnapshot {
  return (
    isRecord(value) &&
    value.resources instanceof Map &&
    value.history instanceof Map &&
    (value.deletions === undefined || value.deletions instanceof Map) &&
    value.policies instanceof Map &&
    typeof value.projectId === "string"
  );
}

/** Parses and validates a persisted delta JSON payload for one deployment's projectId. */
export function parseStoreDelta(raw: string, expectedProjectId: string): StoreDelta {
  const parsed: unknown = JSON.parse(raw);
  if (
    !isRecord(parsed) ||
    parsed.version !== 1 ||
    parsed.projectId !== expectedProjectId ||
    !isRecord(parsed.upserts) ||
    !Array.isArray(parsed.removed) ||
    !isRecord(parsed.appendedHistory) ||
    !isRecord(parsed.deletions)
  ) {
    throw new Error("Invalid preview delta envelope");
  }

  const upserts: Record<string, Record<string, Resource>> = {};
  for (const [type, bucket] of Object.entries(parsed.upserts)) {
    if (!isRecord(bucket)) throw new Error("Invalid preview delta upserts");
    const entries: Record<string, Resource> = {};
    for (const [id, resource] of Object.entries(bucket)) {
      if (!isResource(resource) || resource.resourceType !== type) {
        throw new Error("Invalid preview delta resource");
      }
      entries[id] = resource;
    }
    upserts[type] = entries;
  }

  const removed: string[] = [];
  for (const entry of parsed.removed) {
    if (typeof entry !== "string" || !entry.includes("/")) {
      throw new Error("Invalid preview delta removal");
    }
    removed.push(entry);
  }

  const appendedHistory: Record<string, readonly Resource[]> = {};
  for (const [reference, versions] of Object.entries(parsed.appendedHistory)) {
    if (!reference.includes("/") || !Array.isArray(versions)) {
      throw new Error("Invalid preview delta history");
    }
    const checked: Resource[] = [];
    for (const version of versions) {
      if (!isResource(version)) throw new Error("Invalid preview delta history resource");
      checked.push(version);
    }
    appendedHistory[reference] = checked;
  }

  const deletions: Record<string, Deletion> = {};
  for (const [reference, deletion] of Object.entries(parsed.deletions)) {
    if (!reference.includes("/") || !isDeletion(deletion)) {
      throw new Error("Invalid preview delta deletion");
    }
    deletions[reference] = deletion;
  }

  return {
    version: 1,
    projectId: expectedProjectId,
    upserts,
    removed,
    appendedHistory,
    deletions,
  };
}

function splitReference(reference: string): readonly [string, string] | null {
  const slash = reference.indexOf("/");
  if (slash <= 0 || slash === reference.length - 1) return null;
  return [reference.slice(0, slash), reference.slice(slash + 1)];
}

/** Builds a fresh live store by overlaying a delta onto the immutable base snapshot. */
export function applyDelta(
  base: Pick<PreviewSnapshot, "resources" | "history" | "deletions">,
  delta: StoreDelta | null,
): LocalStore {
  const store = new LocalStore();
  for (const [type, records] of base.resources) {
    store.resources.set(type, new Map(records));
  }
  for (const [type, records] of base.history) {
    store.history.set(type, new Map([...records].map(([id, rows]) => [id, [...rows]])));
  }
  if (base.deletions !== undefined) {
    for (const [reference, deletion] of base.deletions) {
      store.deletions.set(reference, deletion);
    }
  }
  if (delta === null) return store;

  for (const reference of delta.removed) {
    const parts = splitReference(reference);
    if (parts !== null) store.resources.get(parts[0])?.delete(parts[1]);
  }

  for (const [type, records] of Object.entries(delta.upserts)) {
    let bucket = store.resources.get(type);
    if (bucket === undefined) {
      bucket = new Map();
      store.resources.set(type, bucket);
    }
    for (const [id, resource] of Object.entries(records)) {
      bucket.set(id, resource);
    }
  }

  for (const [reference, versions] of Object.entries(delta.appendedHistory)) {
    const parts = splitReference(reference);
    if (parts === null) continue;
    const [type, id] = parts;
    let bucket = store.history.get(type);
    if (bucket === undefined) {
      bucket = new Map();
      store.history.set(type, bucket);
    }
    const baseVersions = base.history.get(type)?.get(id) ?? [];
    bucket.set(id, [...baseVersions, ...versions]);
  }

  for (const [reference, deletion] of Object.entries(delta.deletions)) {
    store.deletions.set(reference, deletion);
  }

  return store;
}

/** Extracts the cumulative delta between the immutable base snapshot and a mutated store. */
export function extractDelta(
  base: Pick<PreviewSnapshot, "resources" | "history" | "deletions">,
  current: LocalStore,
  projectId: string,
): StoreDelta {
  const upserts: Record<string, Record<string, Resource>> = {};
  for (const [type, records] of current.resources) {
    const baseRecords = base.resources.get(type);
    let bucket: Record<string, Resource> | undefined;
    for (const [id, resource] of records) {
      if (baseRecords?.get(id) !== resource) {
        bucket ??= {};
        bucket[id] = resource;
      }
    }
    if (bucket !== undefined) upserts[type] = bucket;
  }

  const removed: string[] = [];
  for (const [type, baseRecords] of base.resources) {
    const currentRecords = current.resources.get(type);
    for (const id of baseRecords.keys()) {
      if (currentRecords?.has(id) !== true) {
        removed.push(`${type}/${id}`);
      }
    }
  }

  const appendedHistory: Record<string, readonly Resource[]> = {};
  for (const [type, records] of current.history) {
    const baseRecords = base.history.get(type);
    for (const [id, versions] of records) {
      const baseLength = baseRecords?.get(id)?.length ?? 0;
      if (versions.length > baseLength) {
        appendedHistory[`${type}/${id}`] = versions.slice(baseLength);
      }
    }
  }

  const deletions: Record<string, Deletion> = {};
  for (const [reference, deletion] of current.deletions) {
    const baseDeletion = base.deletions?.get(reference);
    if (
      baseDeletion === undefined ||
      baseDeletion.versionId !== deletion.versionId ||
      baseDeletion.at !== deletion.at
    ) {
      deletions[reference] = deletion;
    }
  }

  return {
    version: 1,
    projectId,
    upserts,
    removed,
    appendedHistory,
    deletions,
  };
}

/** Whether a candidate store differs from the store it was forked from. */
function storeChanged(before: LocalStore, after: LocalStore): boolean {
  if (before.resources.size !== after.resources.size) return true;
  for (const [type, afterBucket] of after.resources) {
    const beforeBucket = before.resources.get(type);
    if (beforeBucket === undefined || beforeBucket.size !== afterBucket.size) return true;
    for (const [id, resource] of afterBucket) {
      if (beforeBucket.get(id) !== resource) return true;
    }
  }
  if (before.history.size !== after.history.size) return true;
  for (const [type, afterBucket] of after.history) {
    const beforeBucket = before.history.get(type);
    if (beforeBucket === undefined || beforeBucket.size !== afterBucket.size) return true;
    for (const [id, versions] of afterBucket) {
      if ((beforeBucket.get(id)?.length ?? 0) !== versions.length) return true;
    }
  }
  if (before.deletions.size !== after.deletions.size) return true;
  for (const [reference, deletion] of after.deletions) {
    const previous = before.deletions.get(reference);
    if (
      previous === undefined ||
      previous.versionId !== deletion.versionId ||
      previous.at !== deletion.at
    ) {
      return true;
    }
  }
  return false;
}

function isFhirRead(method: string, pathname: string): boolean {
  const upper = method.toUpperCase();
  if (upper === "GET" || upper === "HEAD") return true;
  return upper === "POST" && /^\/fhir\/R4\/[A-Z][A-Za-z]+\/_search\/?$/u.test(pathname);
}

const outcomeResponse = (body: OperationOutcome): Response =>
  new Response(JSON.stringify(body), {
    status: getStatus(body),
    headers: { "content-type": "application/fhir+json; charset=utf-8" },
  });

const storageUnavailable = () =>
  outcomeResponse(serverError(new Error("Preview storage unavailable")));

/**
 * Builds a preview FHIR router over one immutable base snapshot. With `persistence`, reads sync
 * once per request scope and writes persist the delta atomically with optimistic concurrency.
 */
export function createPreviewRouter(
  snapshot: PreviewSnapshot,
  persistence: PreviewPersistence | null,
): PreviewRouter {
  const { policies, projectId } = snapshot;
  const server = new LocalMedplum(projectId);
  const tokens = new Map<string, string>();
  const scopeSyncs = new WeakMap<object, Promise<void>>();

  let liveStore = applyDelta(snapshot, null);
  let currentEtag: string | null = null;
  let storeGeneration = 0;
  let writeTurn: Promise<unknown> = Promise.resolve();

  const tokenFor = (identity: string, policy: AccessPolicy): string => {
    const existing = tokens.get(identity);
    if (existing !== undefined) return existing;
    const issued = server.tokenWith(policy, Infinity);
    tokens.set(identity, issued);
    return issued;
  };

  async function syncFromPersistence(): Promise<void> {
    if (persistence === null) return;
    const generationBefore = storeGeneration;
    const result = await persistence.read(currentEtag);
    // Newer state landed while this read was in flight; never roll it back.
    if (storeGeneration !== generationBefore) return;
    if (result.kind === "empty") {
      if (currentEtag !== null) {
        liveStore = applyDelta(snapshot, null);
        currentEtag = null;
        storeGeneration += 1;
      }
      return;
    }
    if (result.kind === "unchanged") {
      currentEtag = result.etag;
      return;
    }
    liveStore = applyDelta(snapshot, result.delta);
    currentEtag = result.etag;
    storeGeneration += 1;
  }

  async function ensureSyncedForScope(scope: object | undefined): Promise<void> {
    if (persistence === null) return;
    if (scope === undefined) {
      await syncFromPersistence();
      return;
    }
    const existing = scopeSyncs.get(scope);
    if (existing !== undefined) {
      await existing;
      return;
    }
    const pending = syncFromPersistence().catch((error: unknown) => {
      scopeSyncs.delete(scope);
      throw error;
    });
    scopeSyncs.set(scope, pending);
    await pending;
  }

  async function runSerializedWrite(work: () => Promise<Response>): Promise<Response> {
    const run = writeTurn.then(work);
    writeTurn = run.catch(() => undefined);
    return run;
  }

  async function handleMutation(
    request: Request,
    token: string,
    scope: object | undefined,
  ): Promise<Response> {
    const method = request.method.toUpperCase();
    const bodyBytes =
      method === "GET" || method === "HEAD" ? null : Buffer.from(await request.arrayBuffer());
    const baseHeaders = new Headers(request.headers);
    baseHeaders.set("authorization", `Bearer ${token}`);

    const buildAttemptRequest = (): Request =>
      new Request(request.url, {
        method,
        headers: new Headers(baseHeaders),
        ...(bodyBytes !== null && bodyBytes.byteLength > 0 ? { body: bodyBytes } : {}),
      });

    return runSerializedWrite(async () => {
      if (persistence === null) {
        const candidate = liveStore.copy();
        const response = await server.handle(buildAttemptRequest(), candidate);
        if (response.ok && storeChanged(liveStore, candidate)) {
          liveStore = candidate;
          storeGeneration += 1;
        }
        return response;
      }

      for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt += 1) {
        try {
          await syncFromPersistence();
        } catch (error) {
          console.error("[preview] durable store read failed", {
            kind: error instanceof Error ? error.name : "unknown",
          });
          return storageUnavailable();
        }

        const candidate = liveStore.copy();
        const response = await server.handle(buildAttemptRequest(), candidate);
        if (!response.ok) {
          if (response.status === 412 && scope !== undefined) scopeSyncs.delete(scope);
          return response;
        }
        if (!storeChanged(liveStore, candidate)) return response;

        const nextDelta = extractDelta(snapshot, candidate, projectId);
        let written: DeltaWriteResult;
        try {
          written = await persistence.write(nextDelta, currentEtag);
        } catch (error) {
          console.error("[preview] durable store write failed", {
            kind: error instanceof Error ? error.name : "unknown",
          });
          return storageUnavailable();
        }

        if (written.ok) {
          liveStore = candidate;
          currentEtag = written.etag;
          storeGeneration += 1;
          if (scope !== undefined) scopeSyncs.set(scope, Promise.resolve());
          return response;
        }
        // Another instance wrote concurrently; reload and retry with the original FHIR request.
      }

      if (scope !== undefined) scopeSyncs.delete(scope);
      return outcomeResponse(preconditionFailed);
    });
  }

  return {
    async answer(request: Request, identity: string, scope?: object): Promise<Response> {
      const policy = policies.get(identity);
      const { pathname } = new URL(request.url);
      if (policy === undefined || (pathname !== "/fhir/R4" && !pathname.startsWith("/fhir/R4/"))) {
        return new Response(null, { status: 403 });
      }
      const token = tokenFor(identity, policy);
      if (isFhirRead(request.method, pathname)) {
        try {
          await ensureSyncedForScope(scope);
        } catch (error) {
          console.error("[preview] durable store read failed", {
            kind: error instanceof Error ? error.name : "unknown",
          });
          return storageUnavailable();
        }
        request.headers.set("authorization", `Bearer ${token}`);
        return server.handle(request, liveStore);
      }
      return handleMutation(request, token, scope);
    },
  };
}
