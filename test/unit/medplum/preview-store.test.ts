import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getStatus, isOperationOutcome, isResource } from "@medplum/core";
import type { AccessPolicy, Bundle, Patient } from "@medplum/fhirtypes";
import { BlobError, BlobPreconditionFailedError } from "@vercel/blob";

import {
  hasVercelBlob,
  isBlobConflict,
  previewBlobPathname,
} from "../../../medplum/local/preview-blob";
import {
  applyDelta,
  createPreviewRouter,
  extractDelta,
  isPreviewSnapshot,
  parseStoreDelta,
} from "../../../medplum/local/preview-store";
import type {
  DeltaReadResult,
  DeltaWriteResult,
  PreviewPersistence,
  PreviewRouter,
  PreviewSnapshot,
  StoreDelta,
} from "../../../medplum/local/preview-store";
import { LocalMedplum } from "../../../medplum/local/server";

const BASE_URL = "https://preview.invalid";
const IDENTITY = "tester";

const ALLOW_ALL: AccessPolicy = {
  resourceType: "AccessPolicy",
  resource: [{ resourceType: "*" }],
};

function expectPatient(value: unknown): Patient {
  assert.ok(isResource(value) && value.resourceType === "Patient");
  return value;
}

function expectBundle(value: unknown): Bundle {
  assert.ok(isResource(value) && value.resourceType === "Bundle");
  return value;
}

function patientFamilies(bundle: Bundle): string[] {
  const families: string[] = [];
  for (const entry of bundle.entry ?? []) {
    const resource = entry.resource;
    if (resource?.resourceType === "Patient") {
      const family = resource.name?.[0]?.family;
      if (family !== undefined) families.push(family);
    }
  }
  return families;
}

async function makeSnapshot(): Promise<{ snapshot: PreviewSnapshot; seedPatientId: string }> {
  const server = new LocalMedplum("preview-proj-1");
  const seeded = await server.admin.createResource<Patient>({
    resourceType: "Patient",
    active: true,
    name: [{ family: "Seed", given: ["Initial"] }],
  });
  return {
    seedPatientId: seeded.id,
    snapshot: {
      projectId: server.accounts.projectId,
      resources: server.store.resources,
      history: server.store.history,
      deletions: server.store.deletions,
      policies: new Map([[IDENTITY, ALLOW_ALL]]),
    },
  };
}

interface MemoryBlobState {
  etag: string | null;
  raw: string | null;
  version: number;
  reads: number;
  writes: number;
  notModified: number;
  conflicts: number;
  failReads: boolean;
  failWrites: boolean;
  forceConflictsRemaining: number;
}

function createMemoryPersistence(projectId: string): {
  persistence: PreviewPersistence;
  state: MemoryBlobState;
} {
  const state: MemoryBlobState = {
    etag: null,
    raw: null,
    version: 0,
    reads: 0,
    writes: 0,
    notModified: 0,
    conflicts: 0,
    failReads: false,
    failWrites: false,
    forceConflictsRemaining: 0,
  };

  const persistence: PreviewPersistence = {
    async read(ifNoneMatch: string | null): Promise<DeltaReadResult> {
      await Promise.resolve();
      state.reads += 1;
      if (state.failReads) throw new Error("blob read unavailable");
      if (state.raw === null || state.etag === null) return { kind: "empty" };
      if (ifNoneMatch !== null && ifNoneMatch === state.etag) {
        state.notModified += 1;
        return { kind: "unchanged", etag: state.etag };
      }
      return {
        kind: "loaded",
        delta: parseStoreDelta(state.raw, projectId),
        etag: state.etag,
      };
    },
    async write(delta: StoreDelta, expectedEtag: string | null): Promise<DeltaWriteResult> {
      await Promise.resolve();
      state.writes += 1;
      if (state.failWrites) throw new Error("blob write unavailable");
      if (state.forceConflictsRemaining > 0) {
        state.forceConflictsRemaining -= 1;
        state.conflicts += 1;
        return { ok: false, conflict: true };
      }
      if (expectedEtag !== state.etag) {
        state.conflicts += 1;
        return { ok: false, conflict: true };
      }
      state.version += 1;
      state.etag = `"v${state.version}"`;
      state.raw = JSON.stringify(delta);
      return { ok: true, etag: state.etag };
    },
  };

  return { persistence, state };
}

async function fhirRequest(
  router: PreviewRouter,
  method: string,
  path: string,
  options: { body?: unknown; headers?: Record<string, string>; scope?: object } = {},
): Promise<{ status: number; body: unknown }> {
  const headers = new Headers(options.headers);
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set("content-type", "application/fhir+json");
    body = JSON.stringify(options.body);
  }
  const request = new Request(`${BASE_URL}${path}`, { method, headers, body });
  const response = await router.answer(request, IDENTITY, options.scope);
  const text = await response.text();
  return {
    status: response.status,
    body: text === "" ? null : (JSON.parse(text) as unknown),
  };
}

void describe("durable preview store", () => {
  void it("persists creates, updates, deletions, and history across independent router instances", async () => {
    const { snapshot, seedPatientId } = await makeSnapshot();
    const { persistence, state } = createMemoryPersistence(snapshot.projectId);

    // Instance A creates a new patient and updates the seeded patient in a transaction.
    const instanceA = createPreviewRouter(snapshot, persistence);
    const seedRead = await fhirRequest(instanceA, "GET", `/fhir/R4/Patient/${seedPatientId}`);
    assert.equal(seedRead.status, 200);
    const seedPatient = expectPatient(seedRead.body);

    const txCreateAndUpdate = await fhirRequest(instanceA, "POST", "/fhir/R4", {
      body: {
        resourceType: "Bundle",
        type: "transaction",
        entry: [
          {
            request: { method: "POST", url: "Patient" },
            resource: {
              resourceType: "Patient",
              active: true,
              name: [{ family: "Durable", given: ["Demo"] }],
            },
          },
          {
            request: {
              method: "PUT",
              url: `Patient/${seedPatientId}`,
              ifMatch: `W/"${seedPatient.meta?.versionId ?? ""}"`,
            },
            resource: {
              ...seedPatient,
              name: [{ family: "SeedUpdated", given: ["Initial"] }],
            },
          },
        ],
      } satisfies Bundle,
    });
    assert.equal(txCreateAndUpdate.status, 200);
    const txBundle = expectBundle(txCreateAndUpdate.body);
    const createdPatient = expectPatient(txBundle.entry?.[0]?.resource);
    assert.ok(createdPatient.id !== undefined && createdPatient.id !== "");
    assert.equal(state.writes, 1);

    // Instance B (simulating a cold-started serverless instance) observes both changes.
    const instanceB = createPreviewRouter(snapshot, persistence);
    const readCreated = await fhirRequest(
      instanceB,
      "GET",
      `/fhir/R4/Patient/${createdPatient.id}`,
    );
    assert.equal(readCreated.status, 200);
    assert.equal(expectPatient(readCreated.body).name?.[0]?.family, "Durable");

    const readUpdated = await fhirRequest(instanceB, "GET", `/fhir/R4/Patient/${seedPatientId}`);
    assert.equal(readUpdated.status, 200);
    assert.equal(expectPatient(readUpdated.body).name?.[0]?.family, "SeedUpdated");

    // Instance B deletes the seeded patient (from base snapshot) and the newly created patient.
    const delSeed = await fhirRequest(instanceB, "DELETE", `/fhir/R4/Patient/${seedPatientId}`);
    assert.equal(delSeed.status, 200);
    const delCreated = await fhirRequest(
      instanceB,
      "DELETE",
      `/fhir/R4/Patient/${createdPatient.id}`,
    );
    assert.equal(delCreated.status, 200);

    // Instance C (third cold start) sees both deleted and preserves history + 410 tombstones.
    const instanceC = createPreviewRouter(snapshot, persistence);
    const missingSeed = await fhirRequest(instanceC, "GET", `/fhir/R4/Patient/${seedPatientId}`);
    assert.equal(missingSeed.status, 404);
    const missingCreated = await fhirRequest(
      instanceC,
      "GET",
      `/fhir/R4/Patient/${createdPatient.id}`,
    );
    assert.equal(missingCreated.status, 404);

    const seedHistory = await fhirRequest(
      instanceC,
      "GET",
      `/fhir/R4/Patient/${seedPatientId}/_history`,
    );
    assert.equal(seedHistory.status, 200);
    const seedEntries = expectBundle(seedHistory.body).entry ?? [];
    assert.equal(seedEntries[0]?.response?.status, "410");
    assert.equal(seedEntries.length, 3); // 410 deletion + updated + initial

    const createdHistory = await fhirRequest(
      instanceC,
      "GET",
      `/fhir/R4/Patient/${createdPatient.id}/_history`,
    );
    assert.equal(createdHistory.status, 200);
    const createdEntries = expectBundle(createdHistory.body).entry ?? [];
    assert.equal(createdEntries[0]?.response?.status, "410");
    assert.equal(createdEntries.length, 2); // 410 deletion + created
  });

  void it("coalesces reads within one request scope and uses conditional 304 checks across scopes", async () => {
    const { snapshot, seedPatientId } = await makeSnapshot();
    const { persistence, state } = createMemoryPersistence(snapshot.projectId);
    const router = createPreviewRouter(snapshot, persistence);

    // Create one mutation so a persisted delta with an ETag exists.
    const created = await fhirRequest(router, "POST", "/fhir/R4/Patient", {
      body: { resourceType: "Patient", active: true, name: [{ family: "One" }] },
    });
    assert.equal(created.status, 201);
    const readsAfterWrite = state.reads;

    // Three reads inside one request scope perform only one conditional persistence read.
    const scopeOne = {};
    const [r1, r2, r3] = await Promise.all([
      fhirRequest(router, "GET", `/fhir/R4/Patient/${seedPatientId}`, { scope: scopeOne }),
      fhirRequest(router, "POST", "/fhir/R4/Patient/_search", { scope: scopeOne }),
      fhirRequest(router, "GET", `/fhir/R4/Patient/${seedPatientId}`, { scope: scopeOne }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);
    assert.equal(state.reads, readsAfterWrite + 1);
    assert.equal(state.notModified, 1);

    // A new request scope triggers a fresh conditional check (still 304 when unchanged).
    const scopeTwo = {};
    const r4 = await fhirRequest(router, "GET", `/fhir/R4/Patient/${seedPatientId}`, {
      scope: scopeTwo,
    });
    assert.equal(r4.status, 200);
    assert.equal(state.reads, readsAfterWrite + 2);
    assert.equal(state.notModified, 2);
  });

  void it("retries on concurrent Blob write conflicts and preserves non-conflicting changes from both instances", async () => {
    const { snapshot } = await makeSnapshot();
    const { persistence, state } = createMemoryPersistence(snapshot.projectId);

    const instanceA = createPreviewRouter(snapshot, persistence);
    const instanceB = createPreviewRouter(snapshot, persistence);

    // Seed an initial delta so both instances start synced on v1.
    const first = await fhirRequest(instanceA, "POST", "/fhir/R4/Patient", {
      body: { resourceType: "Patient", active: true, name: [{ family: "First" }] },
    });
    assert.equal(first.status, 201);
    await fhirRequest(instanceB, "POST", "/fhir/R4/Patient/_search");

    // Intercept instanceA's first write by having instanceB commit right before it.
    let intercepted = false;
    const racingPersistence: PreviewPersistence = {
      read: async (etag) => persistence.read(etag),
      write: async (delta, expectedEtag) => {
        if (!intercepted) {
          intercepted = true;
          const bRes = await fhirRequest(instanceB, "POST", "/fhir/R4/Patient", {
            body: { resourceType: "Patient", active: true, name: [{ family: "FromB" }] },
          });
          assert.equal(bRes.status, 201);
        }
        return persistence.write(delta, expectedEtag);
      },
    };
    const racingA = createPreviewRouter(snapshot, racingPersistence);
    const aRes = await fhirRequest(racingA, "POST", "/fhir/R4/Patient", {
      body: { resourceType: "Patient", active: true, name: [{ family: "FromA" }] },
    });
    assert.equal(aRes.status, 201);
    assert.equal(state.conflicts, 1);

    // Fresh instance C sees all three created patients (First, FromB, FromA).
    const instanceC = createPreviewRouter(snapshot, persistence);
    const search = await fhirRequest(instanceC, "POST", "/fhir/R4/Patient/_search");
    assert.equal(search.status, 200);
    const families = patientFamilies(expectBundle(search.body));
    assert.ok(families.includes("First"));
    assert.ok(families.includes("FromB"));
    assert.ok(families.includes("FromA"));
  });

  void it("returns a 412 OperationOutcome when conflict retries are exhausted without mutating local state", async () => {
    const { snapshot } = await makeSnapshot();
    const { persistence, state } = createMemoryPersistence(snapshot.projectId);
    const router = createPreviewRouter(snapshot, persistence);

    state.forceConflictsRemaining = 10;
    const response = await fhirRequest(router, "POST", "/fhir/R4/Patient", {
      body: { resourceType: "Patient", active: true, name: [{ family: "Uncommitted" }] },
    });
    assert.equal(response.status, 412);
    assert.ok(isOperationOutcome(response.body));
    assert.equal(getStatus(response.body), 412);

    // The uncommitted resource is not visible locally or in persistence.
    state.forceConflictsRemaining = 0;
    const search = await fhirRequest(router, "POST", "/fhir/R4/Patient/_search");
    const families = patientFamilies(expectBundle(search.body));
    assert.equal(families.includes("Uncommitted"), false);
  });

  void it("does not persist failed mutations or no-op updates, and reports storage outages as 500 OperationOutcomes", async () => {
    const { snapshot, seedPatientId } = await makeSnapshot();
    const { persistence, state } = createMemoryPersistence(snapshot.projectId);
    const router = createPreviewRouter(snapshot, persistence);

    // Invalid update against a missing resource returns 404 and does not write.
    const missing = await fhirRequest(router, "PUT", "/fhir/R4/Patient/does-not-exist", {
      body: { resourceType: "Patient", id: "does-not-exist", active: true },
    });
    assert.equal(missing.status, 404);
    assert.equal(state.writes, 0);

    // No-op update returns 200 without writing a new delta.
    const seed = expectPatient(
      (await fhirRequest(router, "GET", `/fhir/R4/Patient/${seedPatientId}`)).body,
    );
    const noop = await fhirRequest(router, "PUT", `/fhir/R4/Patient/${seedPatientId}`, {
      body: seed,
    });
    assert.equal(noop.status, 200);
    assert.equal(state.writes, 0);

    // Storage read failure returns a 500 OperationOutcome matching checkedAnswers.
    state.failReads = true;
    const failedRead = await fhirRequest(router, "GET", `/fhir/R4/Patient/${seedPatientId}`);
    assert.equal(failedRead.status, 500);
    assert.ok(isOperationOutcome(failedRead.body));
    assert.equal(getStatus(failedRead.body), 500);

    // Storage write failure returns a 500 OperationOutcome and leaves local state untouched.
    state.failReads = false;
    state.failWrites = true;
    const failedWrite = await fhirRequest(router, "POST", "/fhir/R4/Patient", {
      body: { resourceType: "Patient", active: true, name: [{ family: "Failed" }] },
    });
    assert.equal(failedWrite.status, 500);
    assert.ok(isOperationOutcome(failedWrite.body));
    assert.equal(getStatus(failedWrite.body), 500);

    state.failWrites = false;
    const search = await fhirRequest(router, "POST", "/fhir/R4/Patient/_search");
    const families = patientFamilies(expectBundle(search.body));
    assert.equal(families.includes("Failed"), false);
  });

  void it("works in memory when persistence is null and keeps base snapshot immutable", async () => {
    const { snapshot, seedPatientId } = await makeSnapshot();
    const originalHistoryLength = snapshot.history.get("Patient")?.get(seedPatientId)?.length ?? 0;

    const router = createPreviewRouter(snapshot, null);
    const created = await fhirRequest(router, "POST", "/fhir/R4/Patient", {
      body: { resourceType: "Patient", active: true, name: [{ family: "LocalOnly" }] },
    });
    assert.equal(created.status, 201);
    const createdId = expectPatient(created.body).id;
    assert.ok(createdId !== undefined && createdId !== "");

    const readBack = await fhirRequest(router, "GET", `/fhir/R4/Patient/${createdId}`);
    assert.equal(readBack.status, 200);
    assert.equal(snapshot.resources.get("Patient")?.has(createdId), false);
    assert.equal(
      snapshot.history.get("Patient")?.get(seedPatientId)?.length ?? 0,
      originalHistoryLength,
    );
  });

  void it("validates snapshot envelopes, delta payloads, and Blob adapter helpers", async () => {
    const { snapshot } = await makeSnapshot();
    assert.equal(isPreviewSnapshot(snapshot), true);
    assert.equal(isPreviewSnapshot({}), false);

    const store = applyDelta(snapshot, null);
    const emptyDelta = extractDelta(snapshot, store, snapshot.projectId);
    assert.deepEqual(emptyDelta, {
      version: 1,
      projectId: snapshot.projectId,
      upserts: {},
      removed: [],
      appendedHistory: {},
      deletions: {},
    });

    const parsed = parseStoreDelta(JSON.stringify(emptyDelta), snapshot.projectId);
    assert.deepEqual(parsed, emptyDelta);
    assert.throws(() => parseStoreDelta(JSON.stringify(emptyDelta), "other-project"));
    assert.throws(() => parseStoreDelta(JSON.stringify({ version: 2 }), snapshot.projectId));

    assert.equal(previewBlobPathname("proj-123"), "preview-demo/proj-123/delta.json.gz");
    assert.equal(hasVercelBlob({}), false);
    assert.equal(hasVercelBlob({ BLOB_READ_WRITE_TOKEN: "tok" }), true);
    assert.equal(hasVercelBlob({ BLOB_STORE_ID: "store_123" }), true);
    assert.equal(isBlobConflict(new BlobPreconditionFailedError(), false), true);
    assert.equal(isBlobConflict(new BlobError("This blob already exists."), true), true);
    assert.equal(isBlobConflict(new BlobError("This blob already exists."), false), false);
    assert.equal(isBlobConflict(new BlobError("Rate limited"), true), false);
  });
});
