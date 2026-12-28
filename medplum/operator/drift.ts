import { setTimeout } from "node:timers/promises";

import type { ProjectMembership, Reference } from "@medplum/fhirtypes";
import { z } from "zod";

import { ADMINISTRATORS } from "@/platform/medplum/clients";
import type { Identity } from "@/platform/medplum/clients";
import { instantIn, recordCode, stringIn } from "@/platform/medplum/fhir";
import { RECORD } from "@/platform/medplum/names";

import {
  allDefinitions,
  canonicalJson,
  essence,
  readManifest,
  readPolicies,
  readSearches,
  readSettings,
} from "./definitions";
import {
  findRevision,
  heldSince,
  isCurrent,
  NOBODY,
  ON_CALL,
  PORTAL_CLIENT,
  portalClient,
  projectSettings,
  readDefinitions,
  STANDING,
} from "./deploy";
import type { OperatorServer, StoredResource } from "./server";

/* Compares a running project with this folder. A finding names what differs and nothing of what it
   holds, so a report can be kept and sent on. The server is asked to show its own settings by how
   it behaves, because it has no way to tell them. */

/** How long an identity that is only on call may stay. */
const ON_CALL_MS = 24 * 60 * 60_000;
/** The policies a person may have. */
const ROLES: ReadonlySet<string> = new Set(["staff", "portal-administrator", NOBODY]);

/** What is wrong, in words. Empty when the project is as it should be. */
export type Findings = readonly string[];

const differs = (actual: unknown, wanted: unknown) =>
  canonicalJson(actual ?? null) !== canonicalJson(wanted);

const idOf = (reference: Reference | undefined, type: string): string | null =>
  reference?.reference?.startsWith(`${type}/`) === true
    ? reference.reference.slice(type.length + 1)
    : null;

async function checkDefinitions(server: OperatorServer): Promise<Findings> {
  const found = await readDefinitions(server);
  const wanted = new Map(allDefinitions().map((definition) => [definition.url ?? "", definition]));
  const missing = [...wanted].flatMap(([url, definition]) => {
    const same = found.get(url) ?? [];
    const first = same.at(0);
    if (first === undefined) return [`missing definition ${url}`];
    if (same.length > 1) return [`more than one definition ${url}`];
    return essence(first) === essence(definition) ? [] : [`changed definition ${url}`];
  });
  const unknown = [...found.keys()].filter((url) => !wanted.has(url));
  return [...missing, ...unknown.map((url) => `unknown definition ${url}`)];
}

type Policies = readonly StoredResource<
  Extract<Parameters<typeof essence>[0], { resourceType: "AccessPolicy" }>
>[];

function checkPolicies(found: Policies): Findings {
  const wanted = readPolicies();
  const byName = Map.groupBy(found, ({ name }) => name ?? "");
  const missing = [...wanted].flatMap(([name, policy]) => {
    const same = byName.get(name) ?? [];
    const first = same.at(0);
    if (first === undefined) return [`missing policy ${name}`];
    if (same.length > 1) return [`more than one policy ${name}`];
    return essence(first) === essence(policy) ? [] : [`changed policy ${name}`];
  });
  const unknown = found.filter(({ name }) => !wanted.has(name ?? ""));
  return [...missing, ...unknown.map(({ id }) => `unknown policy ${id}`)];
}

async function checkProject(server: OperatorServer, projectId: string, policies: Policies) {
  const project = (await server.search("Project", { _id: projectId })).at(0);
  const nobody = policies.find(({ name }) => name === NOBODY);
  if (project === undefined || nobody === undefined) return ["the project can't be read"];
  const wanted = Object.entries(projectSettings({ reference: `AccessPolicy/${nobody.id}` }));
  const actual = new Map<string, unknown>(Object.entries(project));
  return wanted.flatMap(([name, value]) => {
    // A project's own administrator is not shown this one. The server's behavior tells.
    if (name === "strictMode" && !actual.has(name)) return [];
    return differs(actual.get(name), value) ? [`changed project setting ${name}`] : [];
  });
}

const isKnown = (name: string): name is Identity =>
  [...STANDING, ...ON_CALL].some((identity) => identity === name);

/** Everybody who may enter, against the list of who should. */
async function checkMembers(
  server: OperatorServer,
  policies: Policies,
  { isHeld, now }: { readonly isHeld: boolean; readonly now: Date },
): Promise<Findings> {
  const [clients, memberships] = await Promise.all([
    server.search("ClientApplication"),
    server.search("ProjectMembership"),
  ]);
  const policyNames = new Map(policies.map(({ id, name }) => [id, name ?? ""]));
  const clientNames = new Map(clients.map(({ id, name }) => [id, name ?? ""]));
  const boundTo = ({ accessPolicy, access }: ProjectMembership) =>
    access === undefined ? policyNames.get(idOf(accessPolicy, "AccessPolicy") ?? "") : undefined;

  const findings: string[] = [];
  const admitted = new Map<string, number>();
  for (const membership of memberships) {
    const { id, profile, user, admin, active, meta } = membership;
    const policy = boundTo(membership);
    const clientId = idOf(profile, "ClientApplication");
    const name = clientId === null ? null : clientNames.get(clientId);
    if (clientId === null) {
      const isPerson = idOf(profile, "Practitioner") !== null && idOf(user, "User") !== null;
      const isBound = policy !== undefined && ROLES.has(policy) && admin !== true;
      // Somebody whose access has ended can't enter with it, whatever it says.
      if (active !== false && !(isPerson && isBound)) findings.push(`unbound membership ${id}`);
    } else if (name === undefined || name === null || !isKnown(name)) {
      findings.push(`unknown client membership ${id}`);
    } else {
      admitted.set(name, (admitted.get(name) ?? 0) + 1);
      const isBound =
        policy === name &&
        (admin === true) === ADMINISTRATORS.has(name) &&
        user.reference === profile.reference;
      if (!isBound) findings.push(`changed membership of ${name}`);
      const since = Date.parse(meta.lastUpdated ?? "");
      if (ON_CALL.includes(name) && !(now.getTime() - since < ON_CALL_MS)) {
        findings.push(`${name} was let in more than a day ago`);
      }
    }
  }
  for (const identity of STANDING) {
    if (admitted.get(identity) !== 1) findings.push(`${identity} has no single membership`);
  }
  for (const { id, name = "" } of clients) {
    if (name !== PORTAL_CLIENT && !isKnown(name)) findings.push(`unknown client ${id}`);
  }
  if (!isHeld && admitted.has("importer"))
    findings.push("the importer is let in while writes are open");
  const portals = clients.filter(({ name }) => name === PORTAL_CLIENT);
  const portal = portals.at(0);
  if (portal === undefined || portals.length > 1) findings.push("there is no single portal client");
  else if (essence(portal) !== essence(portalClient())) findings.push("changed portal client");
  return findings;
}

async function checkRevision(server: OperatorServer) {
  const [revisions, revision] = await Promise.all([
    server.search("Basic", {
      code: `${recordCode(RECORD.revision).coding?.[0].system ?? ""}|${RECORD.revision}`,
    }),
    findRevision(server),
  ]);
  if (revision === null || revisions.length !== 1) {
    return { findings: ["there is no single practice revision"], isHeld: false };
  }
  const isUnproven =
    stringIn(revision, "import-source") !== null &&
    instantIn(revision, "import-verified-at") === null;
  return {
    findings: [
      ...(isCurrent(revision) ? [] : ["deployed with other definitions than these"]),
      ...(isUnproven ? ["an import was begun and not yet found to agree with its export"] : []),
    ],
    isHeld: heldSince(revision) !== null,
  };
}

export interface Drift {
  readonly findings: Findings;
  readonly isHeld: boolean;
}

/** What differs between a project and this folder. */
export async function findDrift(
  everywhere: OperatorServer,
  projectId: string,
  now: Date,
): Promise<Drift> {
  const server = everywhere.inProject(projectId);
  const [revision, policies] = await Promise.all([
    checkRevision(server),
    server.search("AccessPolicy"),
  ]);
  const parts = await Promise.all([
    checkProject(server, projectId, policies),
    checkDefinitions(server),
    checkMembers(server, policies, { isHeld: revision.isHeld, now }),
  ]);
  return {
    findings: [...revision.findings, ...checkPolicies(policies), ...parts.flat()],
    isHeld: revision.isHeld,
  };
}

const PROBE_DEADLINE_MS = 10_000;

async function ask(baseUrl: string, path: string, body?: object) {
  const response = await fetch(new URL(path, baseUrl), {
    signal: AbortSignal.timeout(PROBE_DEADLINE_MS),
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  // A refusal says why in its body. A server or a proxy that is down has nothing to say.
  const answer: unknown = response.status < 500 ? await response.json().catch(() => null) : null;
  return { status: response.status, answer };
}

const healthSchema = z.object({ ok: z.boolean(), version: z.string() });
const capabilitySchema = z.object({
  rest: z.array(
    z.object({
      resource: z.array(
        z.object({
          type: z.string(),
          searchParam: z.array(z.object({ name: z.string() })).optional(),
        }),
      ),
    }),
  ),
});

/** The searches every type has. The server does not list them. */
export const EVERYWHERE: ReadonlySet<string> = new Set(["_filter", "_id", "_lastUpdated"]);
/** Medplum's own types, which it leaves out of the list as well. The canary tries those. */
const UNLISTED: ReadonlySet<string> = new Set([
  "AccessPolicy",
  "ProjectMembership",
  "User",
  "UserSecurityRequest",
]);

/** The account a server makes for itself when nobody chose another. */
const DEFAULT_OPERATOR = { email: "admin@example.com", password: "medplum_admin" } as const;

/** What the server itself gets wrong, told from its answers to somebody without any credentials. */
export async function probeServer(baseUrl: string): Promise<Findings> {
  const [health, metadata, registration, defaults] = await Promise.all([
    ask(baseUrl, "healthcheck"),
    ask(baseUrl, "fhir/R4/metadata"),
    // Whether or not it is open, this names a client that can't exist, so nobody is registered.
    ask(baseUrl, "auth/newuser", {
      email: "nobody@mock.com",
      password: "fictional-probe-password",
      firstName: "No",
      lastName: "Body",
      clientId: "00000000-0000-4000-8000-000000000000",
    }),
    ask(baseUrl, "auth/login", { ...DEFAULT_OPERATOR, scope: "openid" }),
  ]);
  const findings: string[] = [];
  const { version } = readManifest().server;
  const running = healthSchema.safeParse(health.answer);
  if (!running.success || !running.data.ok) findings.push("the server is not healthy");
  else if (running.data.version.split("-").at(0) !== version) {
    findings.push(`the server is not version ${version}`);
  }
  const capability = capabilitySchema.safeParse(metadata.answer);
  const supported = new Map(
    (capability.data?.rest ?? [])
      .flatMap(({ resource }) => resource)
      .map(({ type, searchParam = [] }) => [type, new Set(searchParam.map(({ name }) => name))]),
  );
  for (const [type, names] of Object.entries(readSearches())) {
    const missing = names.filter(
      (name) => !EVERYWHERE.has(name) && supported.get(type)?.has(name) !== true,
    );
    if (missing.length > 0 && !UNLISTED.has(type))
      findings.push(`${type} can't be searched by ${missing.join(", ")}`);
  }
  if (!JSON.stringify(registration.answer).includes("Registration is disabled")) {
    findings.push("anybody can register");
  }
  if (defaults.status < 400) findings.push("the server's default account works");
  return findings;
}

const AUDITED = "http://terminology.hl7.org/CodeSystem/audit-event-type|rest";
const AUDIT_TRIES = 10;

/** Whether the server keeps its own record of what is read, told by reading something. */
export async function probeAuditing(
  everywhere: OperatorServer,
  projectId: string,
  now: Date,
): Promise<Findings> {
  const revision = await findRevision(everywhere.inProject(projectId));
  if (revision === null) return ["there is no single practice revision"];
  await everywhere.read("Basic", revision.id);
  const trace = {
    entity: `Basic/${revision.id}`,
    type: AUDITED,
    _lastUpdated: `ge${new Date(now.getTime() - 1000).toISOString()}`,
  };
  for (let turn = 0; turn < AUDIT_TRIES; turn += 1) {
    // The server writes its record down after it has answered.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    if ((await everywhere.search("AuditEvent", trace)).length > 0) return [];
    await setTimeout(300);
  }
  return ["the server keeps no record of its own of what is read"];
}

const configSchema = z.looseObject({
  registerEnabled: z.boolean().optional(),
  saveAuditEvents: z.boolean().optional(),
  logAuditEvents: z.boolean().optional(),
});

/** The server's own configuration against medplum/settings.json, for whoever may read it. */
export function checkConfiguration(contents: unknown): Findings {
  const config = configSchema.parse(contents);
  return Object.entries(readSettings().server).flatMap(([name, wanted]) =>
    config[name] === wanted ? [] : [`changed server setting ${name}`],
  );
}
