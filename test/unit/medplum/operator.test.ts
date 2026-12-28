import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, it } from "node:test";

import { credentialNames } from "@/platform/medplum/clients";
import type { Identity } from "@/platform/medplum/clients";
import { extensionOf, extString, isRecord } from "@/platform/medplum/fhir";
import { RECORD } from "@/platform/medplum/names";

import { runCanary } from "../../../medplum/operator/canary";
import { runCommandLine } from "../../../medplum/operator/commands";
import { readSettings } from "../../../medplum/operator/definitions";
import {
  deploy,
  findRevision,
  grant,
  heldSince,
  holdWrites,
  openWrites,
  rehearse,
  revoke,
  STANDING,
} from "../../../medplum/operator/deploy";
import { checkConfiguration, findDrift } from "../../../medplum/operator/drift";
import { OperatorServer } from "../../../medplum/operator/server";
import { startEmptyServer } from "../../support/medplum";
import type { EmptyServer } from "../../support/medplum";

/* The operator's tool against an empty server. The same tests run on the pinned one. */

const NOW = new Date();
const DAY = 86_400_000;

let server: EmptyServer;
let projectId: string;
let inside: OperatorServer;
let secrets: Map<string, string>;

const keep = (name: string, value: string) => {
  secrets.set(name, value);
};
const deployment = () => ({
  server: server.operator,
  projectId,
  practiceName: "Fictional GI Practice",
  keep,
  now: NOW,
});
const drift = async (now = NOW) => findDrift(server.operator, projectId, now);

const signInAs = async (identity: Identity) => {
  const names = credentialNames(identity);
  return OperatorServer.signIn(server.url, {
    clientId: secrets.get(names.clientId) ?? "",
    clientSecret: secrets.get(names.clientSecret) ?? "",
  });
};

async function revision() {
  const found = await findRevision(inside);
  assert.ok(found);
  return found;
}

beforeEach(async () => {
  server = await startEmptyServer();
  secrets = new Map();
  const project = await server.operator.create({
    resourceType: "Project",
    name: "Fictional project",
    ...readSettings().project,
  });
  projectId = project.id;
  inside = server.operator.inProject(projectId);
});

void describe("a deployment", () => {
  void it("brings an empty project to what medplum/ says, with writes held", async () => {
    const expected = await rehearse(deployment());
    assert.equal(secrets.size, 0, "a rehearsal hands out nothing");
    assert.deepEqual(await inside.search("AccessPolicy"), []);

    const first = await deploy(deployment());
    assert.deepEqual(first.created.toSorted(), expected.created.toSorted());
    assert.equal(secrets.size, 2 + STANDING.length * 2);
    assert.equal(heldSince(await revision()), NOW.toISOString());
    assert.deepEqual(await drift(), { findings: [], isHeld: true });
    assert.deepEqual(await deploy(deployment()), { created: [], changed: [], removed: [] });
  });

  void it("gives every identity its own policy, and the portal's client none", async () => {
    await deploy(deployment());
    const requests = await signInAs("requests");
    assert.equal((await requests.search("Basic")).length, 1);
    await assert.rejects(requests.search("AccessPolicy"));
    await assert.rejects(
      OperatorServer.signIn(server.url, {
        clientId: secrets.get("MEDPLUM_PORTAL_CLIENT_ID") ?? "",
        clientSecret: "",
      }),
    );
  });

  void it("changes a project in use only while writes are held, and keeps its revision", async () => {
    await deploy(deployment());
    await openWrites(inside);
    const used = await revision();
    await inside.update(used, {
      ...used,
      extension: [...(used.extension ?? []), ...extString("nonce", "used")],
    });
    const [policy] = await inside.search("AccessPolicy", { "name:exact": "staff" });
    await inside.update(policy, { ...policy, resource: [{ resourceType: "Patient" }] });

    await assert.rejects(deploy(deployment()), /Hold writes/u);
    await holdWrites(inside, NOW);
    const repaired = await deploy(deployment());
    const changed = ["policy staff", "practice revision"];
    assert.deepEqual(repaired, { created: [], changed, removed: [] });
    assert.deepEqual((await drift()).findings, []);
    const kept = await revision();
    assert.equal(kept.id, used.id);
    assert.equal(extensionOf(kept, "nonce")?.valueString, "used");
    assert.equal(heldSince(kept), NOW.toISOString(), "it leaves opening to somebody else");
  });

  void it("goes on where one that broke off had stopped", async () => {
    await deploy(deployment());
    const { client } = await clientOf("billing");
    const [membership] = await inside.search("ProjectMembership", {
      profile: `ClientApplication/${client.id}`,
    });
    await inside.remove(membership);
    assert.deepEqual((await drift()).findings, ["billing has no single membership"]);
    secrets.clear();
    const { created } = await deploy(deployment());
    assert.deepEqual(created, ["membership of billing"]);
    assert.equal(secrets.size, 0, "a secret that exists is never replaced on the way");
  });
});

async function clientOf(name: string) {
  const [client] = await inside.search("ClientApplication", { "name:exact": name });
  return { client, reference: { reference: `ClientApplication/${client.id}` } };
}

void describe("the check", () => {
  beforeEach(async () => {
    await deploy(deployment());
    await openWrites(inside);
  });

  void it("finds an account that no policy holds", async () => {
    const { reference } = await clientOf("requests");
    const project = { reference: `Project/${projectId}` };
    const person = await inside.create({
      resourceType: "Practitioner",
      name: [{ text: "Robin Example" }],
    });
    const { id } = await inside.create({
      resourceType: "ProjectMembership",
      project,
      user: reference,
      profile: { reference: `Practitioner/${person.id}` },
    });
    assert.deepEqual((await drift()).findings, [`unbound membership ${id}`]);
  });

  void it("finds a client, a policy and a definition nobody reviewed", async () => {
    const client = await inside.create({ resourceType: "ClientApplication", name: "helper" });
    const policy = await inside.create({ resourceType: "AccessPolicy", name: "helper" });
    const url = "https://westchasegi.com/fhir/StructureDefinition/helper";
    await inside.create({
      resourceType: "CodeSystem",
      url,
      status: "active",
      content: "not-present",
    });
    assert.deepEqual(
      (await drift()).findings.toSorted(),
      [
        `unknown client ${client.id}`,
        `unknown policy ${policy.id}`,
        `unknown definition ${url}`,
      ].toSorted(),
    );
    assert.equal(await revoke(inside, "helper"), true);
    assert.equal(await revoke(inside, "helper"), false);
  });

  void it("finds more rights than an identity should have", async () => {
    const { client } = await clientOf("requests");
    const [membership] = await inside.search("ProjectMembership", {
      profile: `ClientApplication/${client.id}`,
    });
    await inside.update(membership, { ...membership, admin: true });
    assert.deepEqual((await drift()).findings, ["changed membership of requests"]);
  });

  void it("finds changed settings and a second revision", async () => {
    const project = await server.operator.read("Project", projectId);
    await server.operator.update(project, { ...project, features: [], defaultProfile: [] });
    const { id: _id, meta: _meta, ...copy } = await revision();
    const second = await inside.create({ ...copy, identifier: undefined });
    assert.ok(isRecord(second, RECORD.revision));
    assert.deepEqual((await drift()).findings.toSorted(), [
      "changed project setting defaultProfile",
      "changed project setting features",
      "there is no single practice revision",
    ]);
  });

  void it("lets an identity in for one task, and says when it has stayed too long", async () => {
    await grant(deployment(), "records-custodian");
    await signInAs("records-custodian");
    assert.deepEqual((await drift()).findings, []);
    assert.deepEqual((await drift(new Date(Date.now() + 2 * DAY))).findings, [
      "records-custodian was let in more than a day ago",
    ]);
    const earlier = secrets.get(credentialNames("records-custodian").clientSecret);
    await grant(deployment(), "records-custodian");
    assert.notEqual(secrets.get(credentialNames("records-custodian").clientSecret), earlier);
    await revoke(inside, "records-custodian");
    await assert.rejects(signInAs("records-custodian"));
    assert.deepEqual((await drift()).findings, []);
  });

  void it("runs without the server's administrator, and can close but not open", async () => {
    await grant(deployment(), "definitions-check");
    const checker = await signInAs("definitions-check");
    assert.deepEqual(await findDrift(checker, projectId, NOW), { findings: [], isHeld: false });
    await holdWrites(checker, NOW);
    assert.equal(heldSince(await revision()), NOW.toISOString());
    await assert.rejects(openWrites(checker));
    const [client] = await checker.search("ClientApplication", { "name:exact": "billing" });
    assert.equal(client.secret, undefined);
  });
});

void describe("the canary", () => {
  void it("passes on a server that keeps its word, and shuts its project", async () => {
    assert.deepEqual(await runCanary(server.url, server.operator), []);
    const projects = await server.operator.search("Project");
    const canaries = projects.filter(({ name }) => name?.startsWith("canary ") === true);
    assert.ok(canaries.length > 0);
    assert.ok(canaries.every(({ active }) => active === false));
  });
});

void describe("the command line", () => {
  const run = async (...args: readonly string[]) => {
    const lines: string[] = [];
    const isDone = await runCommandLine(args, (line) => {
      lines.push(line);
    });
    return { isDone, text: lines.join("\n") };
  };

  void it("explains itself, and says what a command is missing", async () => {
    assert.match((await run("help")).text, /npm run medplum -- <command>/u);
    assert.equal((await run("no-such-command")).isDone, false);
    assert.deepEqual(await run("deploy"), {
      isDone: false,
      text: "This command needs --credentials",
    });
    assert.match((await run("grant", "somebody", "--credentials", "x")).text, /^Name one of/u);
    assert.match((await run("hold-request", "x", "--admin", "y")).text, /--reason/u);
  });

  void it("never writes credentials over a file that is there, nor for anybody else to read", async () => {
    const folder = mkdtempSync(join(tmpdir(), "wgi-operator-"));
    try {
      const file = join(folder, "credentials");
      // Without an operator's credentials it stops right after making the file.
      delete process.env.MEDPLUM_OPERATOR_EMAIL;
      const first = await run("grant", "records-custodian", "--credentials", file);
      assert.equal(first.isDone, false);
      assert.equal(readFileSync(file, "utf8"), "");
      assert.equal(statSync(file).mode & 0o777, 0o600);
      const second = await run("grant", "records-custodian", "--credentials", file);
      assert.match(second.text, /exists already/u);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

void describe("the server's own configuration", () => {
  void it("is held to medplum/settings.json", () => {
    const right = { ...readSettings().server, baseUrl: "https://medplum.example.test/" };
    assert.deepEqual(checkConfiguration(right), []);
    assert.deepEqual(checkConfiguration({ ...right, registerEnabled: undefined }), [
      "changed server setting registerEnabled",
    ]);
  });
});
