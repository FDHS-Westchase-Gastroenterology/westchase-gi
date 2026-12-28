import { randomUUID } from "node:crypto";

import { credentialNames } from "@/platform/medplum/clients";
import { MedplumConnection } from "@/platform/medplum/connection";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { FailureKind } from "@/platform/medplum/failure";
import { refTo } from "@/platform/medplum/fhir";
import type { AuditEvent, Basic, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, PRACTICE, SYSTEM } from "@/platform/medplum/names";
import { FhirReader, token } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";

import { readSearches, readSettings } from "./definitions";
import { deploy, inBatches, openWrites, revoke } from "./deploy";
import { EVERYWHERE } from "./drift";
import type { Findings } from "./drift";
import { OperatorServer } from "./server";

/* Proves on a running server, in a project of its own with fictional records only, that a command
   leaves everything or nothing. It asks for the three ways a commit is turned away after its first
   entry was fine, and looks for what they left behind. */

const IDENTITY = "patients";

interface Rehearsal {
  readonly server: OperatorServer;
  readonly connection: MedplumConnection;
  readonly memberId: string;
  readonly clientId: string;
}

const evidence = (
  { memberId, clientId }: Rehearsal,
  kind: "access" | "business",
): AuditEvent & { readonly id?: undefined } => ({
  resourceType: "AuditEvent",
  type: { system: SYSTEM.audit, code: kind },
  subtype: [{ system: SYSTEM.action, code: "patient.register" }],
  action: "C",
  recorded: new Date().toISOString(),
  outcome: "0",
  agent: [
    { requestor: true, who: refTo("Practitioner", memberId) },
    { requestor: false, who: refTo("ClientApplication", clientId) },
  ],
  source: { observer: { display: "canary" } },
  entity: [{ role: { system: SYSTEM.audit, code: "receipt" }, name: "receipt" }],
});

/** Registers somebody fictional, the way a command does, with an entry of evidence at the end. */
function registration(revision: Stored<Basic>, last: AuditEvent & { readonly id?: undefined }) {
  const tx = new Transaction();
  tx.create({ resourceType: "Patient", active: true, name: [{ text: "Canary Example" }] });
  tx.update(revision, revision);
  tx.create(last);
  return tx;
}

/** Everything a turned away commit could leave behind, as one comparable word. */
async function traces({ server }: Rehearsal): Promise<string> {
  const [patients, evidences, revisions] = await Promise.all([
    server.search("Patient"),
    server.search("AuditEvent", { type: `${SYSTEM.audit}|business,${SYSTEM.audit}|access` }),
    server.search("Basic"),
  ]);
  const versions = revisions.map(({ id, meta }) => `${id}@${meta.versionId}`).toSorted();
  return `${patients.length} ${evidences.length} ${versions.join(" ")}`;
}

async function outcomeOf(rehearsal: Rehearsal, tx: Transaction): Promise<FailureKind | "accepted"> {
  try {
    await tx.commit(rehearsal.connection);
    return "accepted";
  } catch (error) {
    if (error instanceof MedplumFailure) return error.kind;
    throw error;
  }
}

async function readRevision(reader: FhirReader): Promise<Stored<Basic>> {
  const identifier = token(IDENTIFIER.practice, PRACTICE);
  const revision = await reader.only("Basic", { identifier });
  if (revision === null) throw new Error("The canary has no practice revision");
  return revision;
}

async function prove(rehearsal: Rehearsal): Promise<Findings> {
  const reader = new FhirReader(rehearsal.connection);
  const first = await readRevision(reader);
  const findings: string[] = [];
  const before = await traces(rehearsal);
  // What is there has to be counted before the command, and again after it.
  // react-doctor-disable-next-line react-doctor/server-sequential-independent-await
  const accepted = await outcomeOf(rehearsal, registration(first, evidence(rehearsal, "business")));
  if (accepted !== "accepted") findings.push(`a valid command was not accepted (${accepted})`);
  const after = await traces(rehearsal);
  if (after === before || !after.startsWith("1 1 ")) {
    findings.push("a valid command was not stored as a whole");
  }

  const current = await readRevision(reader);
  const { agent: _agent, ...unattributed } = evidence(rehearsal, "business");
  const attempts = [
    ["a late entry that is not valid", registration(current, { ...unattributed, agent: [] })],
    ["an outdated revision", registration(first, evidence(rehearsal, "business"))],
    ["evidence it may not write", registration(current, evidence(rehearsal, "access"))],
  ] as const;
  for (const [what, tx] of attempts) {
    // One after the other: each has to leave the project as the one before it found it.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    if ((await outcomeOf(rehearsal, tx)) === "accepted") {
      findings.push(`a command with ${what} was accepted`);
    }
    if ((await traces(rehearsal)) !== after) {
      findings.push(`a command with ${what} left something behind`);
    }
  }
  return findings;
}

/** Runs every search the app relies on, so that an index that is not there yet shows here. */
async function search(server: OperatorServer): Promise<Findings> {
  const findings: string[] = [];
  const searches = Object.entries(readSearches()).flatMap(([type, names]) =>
    names.filter((name) => !EVERYWHERE.has(name)).map((name) => ({ type, name })),
  );
  await inBatches(searches, async ({ type, name }) => {
    if (!(await server.canSearch(type, name))) {
      findings.push(`${type} can't be searched by ${name}`);
    }
  });
  return findings;
}

/** Runs the canary and shuts its project again. Empty when the server passed. */
export async function runCanary(baseUrl: string, server: OperatorServer): Promise<Findings> {
  const project = await server.create({
    resourceType: "Project",
    name: `canary ${randomUUID()}`,
    ...readSettings().project,
  });
  const inside = server.inProject(project.id);
  const secrets = new Map<string, string>();
  try {
    await deploy({
      server,
      projectId: project.id,
      practiceName: "Canary Practice",
      keep: (name, value) => {
        secrets.set(name, value);
      },
      now: new Date(),
    });
    await openWrites(inside);
    const names = credentialNames(IDENTITY);
    const clientId = secrets.get(names.clientId) ?? "";
    const { accessToken } = await OperatorServer.signIn(baseUrl, {
      clientId,
      clientSecret: secrets.get(names.clientSecret) ?? "",
    });
    const member = await inside.create({
      resourceType: "Practitioner",
      name: [{ text: "Robin Example" }],
    });
    const connection = new MedplumConnection({ baseUrl, accessToken });
    const rehearsal = { server: inside, connection, memberId: member.id, clientId };
    return [...(await prove(rehearsal)), ...(await search(inside))];
  } finally {
    const clients = await inside.search("ClientApplication");
    await inBatches(clients, async ({ name = "" }) => revoke(inside, name));
    const latest = await server.read("Project", project.id);
    await server.update(latest, { ...latest, active: false });
  }
}
