import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { before, describe, it } from "node:test";

import { MedplumConnection } from "@/platform/medplum/connection";
import { MedplumFailure } from "@/platform/medplum/failure";
import { hasResourceType } from "@/platform/medplum/fhir";
import type { Bundle, BundleEntry } from "@/platform/medplum/fhir";
import { FhirReader } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";

import { readSettings } from "../../medplum/operator/definitions";
import { OperatorServer } from "../../medplum/operator/server";
import { startEmptyServer } from "../support/medplum";

/* What the app takes from the pinned server's transactions, asked of the server itself: that a
   bundle commits whole or not at all, how large one may be, and what a project without the feature
   does instead. If an upgrade changes any of it, this says so before the app does. */
if (process.env.MEDPLUM_TEST_BASE_URL === undefined) {
  throw new Error("MEDPLUM_TEST_BASE_URL must name the pinned Medplum server");
}

interface Project {
  readonly records: OperatorServer;
  readonly connection: MedplumConnection;
}

/** A project of its own with a sign-in that may do anything in it. */
async function projectWith(features: "nothing" | "transactions"): Promise<Project> {
  const { url, operator } = await startEmptyServer();
  const { id } = await operator.create({
    resourceType: "Project",
    name: `atomicity ${randomUUID()}`,
    ...readSettings().project,
    features: features === "nothing" ? [] : ["transaction-bundles"],
  });
  const records = operator.inProject(id);
  const clientSecret = randomBytes(24).toString("hex");
  const client = await records.create({ resourceType: "ClientApplication", secret: clientSecret });
  const profile = { reference: `ClientApplication/${client.id}` };
  await records.create({
    resourceType: "ProjectMembership",
    project: { reference: `Project/${id}` },
    user: profile,
    profile,
  });
  const { accessToken } = await OperatorServer.signIn(url, { clientId: client.id, clientSecret });
  return { records, connection: new MedplumConnection({ baseUrl: url, accessToken }) };
}

const creation = (name: string): BundleEntry => ({
  fullUrl: `urn:uuid:${randomUUID()}`,
  request: { method: "POST", url: "Patient" },
  resource: { resourceType: "Patient", name: [{ text: name }] },
});
const transaction = (entry: BundleEntry[]): Bundle => ({
  resourceType: "Bundle",
  type: "transaction",
  entry,
});
const several = (count: number) => Array.from({ length: count }, (_, index) => `Pat ${index}`);

/** The statuses of an accepted bundle, or null when the server turned the whole of it away. */
async function statusesOf({ connection }: Project, bundle: Bundle) {
  let answer: unknown;
  try {
    answer = await connection.postBundle(bundle);
  } catch {
    return null;
  }
  assert.ok(hasResourceType(answer, "Bundle"));
  return (answer.entry ?? []).map(({ response }) => response?.status.slice(0, 3));
}
const patientsOf = async ({ records }: Project) => (await records.search("Patient")).length;

void describe("a transaction on the pinned server", () => {
  let project: Project;
  before(async () => {
    project = await projectWith("transactions");
  });

  void it("leaves nothing when its last entry fails", async () => {
    const before_ = await patientsOf(project);
    const outdated: BundleEntry = {
      request: { method: "PUT", url: `Patient/${randomUUID()}` },
      resource: { resourceType: "Patient", id: randomUUID() },
    };
    const entries = [...several(20).map(creation), outdated];
    assert.equal(await statusesOf(project, transaction(entries)), null);
    assert.equal(await patientsOf(project), before_);
  });

  void it("updates 50 records at once and refuses 51", async () => {
    const created = await statusesOf(project, transaction(several(51).map(creation)));
    assert.equal(created?.length, 51, "creates are not counted");
    const patients = (await project.records.search("Patient")).slice(0, 51);
    const change = (count: number) =>
      transaction(
        patients.slice(0, count).map((patient) => ({
          request: { method: "PUT", url: `Patient/${patient.id}` },
          resource: { ...patient, active: false },
        })),
      );
    assert.equal(await statusesOf(project, change(51)), null);
    const untouched = await project.records.search("Patient", { active: "false" });
    assert.equal(untouched.length, 0);
    const accepted = await statusesOf(project, change(50));
    assert.deepEqual(
      accepted,
      Array.from({ length: 50 }, () => "200"),
    );
  });

  void it("takes a conditional entry in a bundle of 8 and refuses one of 9", async () => {
    const conditional = (value: string): BundleEntry => ({
      fullUrl: `urn:uuid:${randomUUID()}`,
      request: { method: "POST", url: "Patient", ifNoneExist: `identifier=${value}` },
      resource: { resourceType: "Patient", identifier: [{ value }] },
    });
    const bundleOf = (count: number) =>
      transaction([conditional(randomUUID()), ...several(count - 1).map(creation)]);
    const before_ = await patientsOf(project);
    assert.equal(await statusesOf(project, bundleOf(9)), null);
    assert.equal(await patientsOf(project), before_);
    assert.equal((await statusesOf(project, bundleOf(8)))?.length, 8);
    assert.equal(await patientsOf(project), before_ + 8);
  });
});

void describe("a project without transactions", () => {
  void it("keeps the first half of a failed command, which the app reports as damage", async () => {
    const project = await projectWith("nothing");
    const { id } = await project.records.create({ resourceType: "Basic", code: { text: "one" } });
    const reader = new FhirReader(project.connection);
    const stale = await reader.read("Basic", id);
    assert.ok(stale);
    const next = new Transaction();
    next.update(stale, { ...stale, code: { text: "two" } });
    await next.commit(project.connection);
    const tx = new Transaction();
    tx.create({ resourceType: "Patient", name: [{ text: "Left behind" }] });
    tx.update(stale, { ...stale, code: { text: "three" } });
    await assert.rejects(
      tx.commit(project.connection),
      (error) => error instanceof MedplumFailure && error.kind === "integrity",
    );
    assert.equal(await patientsOf(project), 1, "this is what the feature is there to prevent");
  });
});
