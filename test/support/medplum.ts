import { randomBytes, randomUUID } from "node:crypto";

import { z } from "zod";

import {
  ADMINISTRATORS,
  credentialNames,
  forgetServiceTokens,
  OPERATOR_IDENTITIES,
  readerFor,
  SERVICE_IDENTITIES,
  WORKER_IDENTITIES,
} from "@/platform/medplum/clients";
import type { Identity } from "@/platform/medplum/clients";
import { hasResourceType, isRecord, otherExtensions } from "@/platform/medplum/fhir";
import type {
  AccessPolicy,
  Extension,
  Resource,
  ResourceOf,
  ResourceType,
  Stored,
} from "@/platform/medplum/fhir";
import { RECORD, SYSTEM } from "@/platform/medplum/names";
import { forgetRevision } from "@/platform/medplum/revision";
import type { FhirReader } from "@/platform/medplum/search";
import { toStaffAccess } from "@/platform/session/member";
import type { StaffRole } from "@/platform/session/roles";

import { LocalMedplum } from "../../medplum/local/server";
import {
  defaultProfiles,
  readPolicies,
  readProfiles,
  readSettings,
  toProfile,
} from "../../medplum/operator/definitions";
import { OperatorServer } from "../../medplum/operator/server";
import { seedProject } from "../../medplum/seeds/practice";
import type { Create } from "../../medplum/seeds/practice";
import { resetTables } from "./tables";

/* A Medplum project for one test. The code under test reaches it the way it reaches the real one:
   through its settings, its credentials and `fetch`. In the unit tests an in-memory server in this
   process answers. In the integration workflow the pinned server does, and the same tests run
   against a new project of their own (MEDPLUM_TEST_BASE_URL). */

const LOCAL_URL = "http://127.0.0.1:1/";

/** Decides what becomes of one request: `forward` lets it through. */
export type Fault = (request: Request, forward: () => Promise<Response>) => Promise<Response>;

/** Whether this request commits a command: its transaction is all that is posted to the root. */
export const isCommit = (request: Request): boolean =>
  request.method === "POST" && /^\/fhir\/R4\/?$/u.test(new URL(request.url).pathname);

/** Drops the connection before any answer arrives. */
export const dropped = async (): Promise<Response> => Promise.reject(new TypeError("fetch failed"));

/** Answers the requests this picks with an error, and lets the others through. */
export const failing =
  (picks: (request: Request) => boolean | Promise<boolean>, status = 503): Fault =>
  async (request, forward) =>
    (await picks(request))
      ? Response.json({ resourceType: "OperationOutcome" }, { status })
      : forward();

/** Lets the first commit land on the server, then drops or replaces its answer. */
export function loseCommit(lose: () => Promise<Response> = dropped) {
  let count = 0;
  const fault: Fault = async (request, forward) => {
    const response = await forward();
    if (!isCommit(request) || count > 0) return response;
    count += 1;
    return lose();
  };
  return { fault, count: () => count };
}

/** Lets requests through until a commit lands, then drops its answer and everything after. */
export function silentAfterCommit(): Fault {
  let silent = false;
  return async (request, forward) => {
    if (silent) throw new TypeError("fetch failed");
    const response = await forward();
    if (!isCommit(request)) return response;
    silent = true;
    throw new TypeError("fetch failed");
  };
}

/** The stored records, as an administrator who may see and change everything. */
interface Records {
  readonly create: Create;
  readonly update: <T extends Resource>(resource: Stored<T>) => Promise<Stored<T>>;
  /** Stores a broken record, which nobody could do through the project's profiles. */
  readonly damage: <T extends Resource>(resource: Stored<T>) => Promise<Stored<T>>;
  all<Type extends ResourceType>(
    type: Type,
    params?: Readonly<Record<string, string>>,
  ): Promise<readonly Stored<ResourceOf<Type>>[]>;
}

export interface TestStaff {
  readonly id: string;
  readonly email: string;
  readonly role: StaffRole;
}

export interface TestMedplum {
  readonly records: Records;
  /** Puts something in the way of every request until it is set back to null. */
  readonly interfere: (fault: Fault | null) => void;
  /** Runs `work` under `fault` and clears it afterwards, even if `work` throws. */
  readonly during: <T>(fault: Fault, work: () => Promise<T>) => Promise<T>;
  readonly staff: (role?: StaffRole, name?: string) => Promise<TestStaff>;
  /** Reads what somebody with this access policy may see. */
  readonly readerAs: (policy: RolePolicy) => Promise<FhirReader>;
  /** An access token of somebody with this access policy, for what no screen would send. */
  readonly tokenAs: (policy: RolePolicy) => Promise<string>;
}

/** Replaces one mark on the practice revision and returns a callback that restores the prior marks. */
export async function markRevision(
  medplum: TestMedplum,
  extension: readonly Extension[],
): Promise<() => Promise<void>> {
  const revision = (await medplum.records.all("Basic")).find((one) =>
    isRecord(one, RECORD.revision),
  );
  if (revision === undefined) throw new Error("There is no practice revision");
  const names = extension.map(({ url }) => url.slice(url.lastIndexOf("/") + 1));
  const saved = await medplum.records.update({
    ...revision,
    extension: [...otherExtensions(revision, names), ...extension],
  });
  return async () => {
    await medplum.records.update({ ...saved, extension: revision.extension });
  };
}

/** Every audit event of the given portal kind (`access` or `business`). */
export const auditEvents = async (medplum: TestMedplum, kind: "access" | "business") =>
  medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|${kind}` });

/** Asserts that `MEDPLUM_TEST_BASE_URL` is configured for pinned-server integration tests. */
export function requirePinnedMedplum(): string {
  const url = process.env.MEDPLUM_TEST_BASE_URL;
  if (url === undefined) {
    throw new Error("MEDPLUM_TEST_BASE_URL must name the pinned Medplum server");
  }
  return url;
}

const policies = readPolicies();
/** The policies people sign in with, which the account worker looks up by name. */
const ROLE_POLICIES = ["staff", "portal-administrator"] as const;
type RolePolicy = (typeof ROLE_POLICIES)[number];

function policyFor(name: string): AccessPolicy {
  const policy = policies.get(name);
  if (policy === undefined) throw new Error(`There is no ${name} policy`);
  return policy;
}

function isStoredHere<T extends Resource>(resource: T): resource is Stored<T> {
  return resource.id !== undefined && resource.meta?.versionId !== undefined;
}

function storedOf<T extends Resource>(resource: T): Stored<T> {
  if (!isStoredHere(resource)) throw new TypeError(`${resource.resourceType} was not stored`);
  return resource;
}

/** A record that names no profile, as from before there were any. */
function unprofiled<T extends Resource>(resource: Stored<T>): Stored<T> {
  const { profile: _profile, ...meta } = resource.meta;
  return { ...resource, meta };
}

const real = globalThis.fetch;
let baseUrl = LOCAL_URL;
let local: LocalMedplum | null = null;
let fault: Fault | null = null;

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (!request.url.startsWith(baseUrl)) return real(request);
  const forward = async () =>
    local === null ? real(request.clone()) : local.handle(request.clone());
  return fault === null ? forward() : fault(request, forward);
};

function signInWith(identity: Identity, clientId: string, clientSecret: string): void {
  const names = credentialNames(identity);
  process.env[names.clientId] = clientId;
  process.env[names.clientSecret] = clientSecret;
}

const identities = [...SERVICE_IDENTITIES, ...WORKER_IDENTITIES, ...OPERATOR_IDENTITIES];

interface Project {
  readonly records: Records;
  readonly tokenWith: (policy: AccessPolicy) => Promise<string>;
}

function localProject(): Project {
  const server = new LocalMedplum();
  local = server;
  process.env.MEDPLUM_PROJECT_ID = server.accounts.projectId;
  process.env.MEDPLUM_PORTAL_CLIENT_ID = "portal";
  for (const identity of identities) {
    const secret = `fictional-${identity}`;
    const admin = ADMINISTRATORS.has(identity);
    server.addClient(identity, { secret, policy: policyFor(identity), admin });
    signInWith(identity, identity, secret);
  }
  const records: Records = {
    create: async (resource) => storedOf(await server.admin.createResource(resource)),
    update: async (resource) => storedOf(await server.admin.updateResource(resource)),
    damage: async (resource) => storedOf(await server.admin.updateResource(unprofiled(resource))),
    all: async (type, params = {}) => {
      const query = new URLSearchParams({ ...params, _count: "1000" });
      const found = await server.admin.searchType(type, query.toString());
      return found.map((resource) => storedOf(resource));
    },
  };
  return { records, tokenWith: async (policy) => Promise.resolve(server.tokenWith(policy)) };
}

const savedSchema = z.object({
  id: z.string(),
  meta: z.looseObject({ versionId: z.string(), lastUpdated: z.string() }),
});
const bundleSchema = z.object({
  entry: z.array(z.object({ resource: z.unknown() })).optional(),
});

/** What was sent, as the version the server made of it. */
function storedAs<T extends Resource>(sent: T, answer: unknown): Stored<T> {
  const { id, meta } = savedSchema.parse(answer);
  return storedOf({ ...sent, id, meta: { ...sent.meta, ...meta } });
}

const adminCredentials = () => ({
  email: process.env.MEDPLUM_TEST_ADMIN_EMAIL ?? "",
  password: process.env.MEDPLUM_TEST_ADMIN_PASSWORD ?? "",
  code: null,
});

/* The real server as its super administrator. These calls are made without the SDK, which would
   compare its token with the clock that a test has set. */
class RealServer {
  readonly #base: URL;
  readonly #token: string;

  private constructor(url: string, token: string) {
    this.#base = new URL("fhir/R4/", url);
    this.#token = token;
  }

  static async signIn(url: string): Promise<RealServer> {
    const { accessToken } = await OperatorServer.signIn(url, adminCredentials());
    return new RealServer(url, accessToken);
  }

  async #call(method: "GET" | "POST" | "PUT", path: string, body?: Resource): Promise<unknown> {
    const response = await real(new URL(path, this.#base), {
      method,
      headers: {
        authorization: `Bearer ${this.#token}`,
        "content-type": "application/fhir+json",
        "x-medplum": "extended",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const answer: unknown = await response.json();
    if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(answer)}`);
    return answer;
  }

  async create<T extends Resource>(resource: T): Promise<Stored<T>> {
    return storedAs(resource, await this.#call("POST", resource.resourceType, resource));
  }

  async update<T extends Resource>(resource: Stored<T>): Promise<Stored<T>> {
    const path = `${resource.resourceType}/${resource.id}`;
    return storedAs(resource, await this.#call("PUT", path, resource));
  }

  async search<Type extends ResourceType>(
    type: Type,
    params: Readonly<Record<string, string>>,
  ): Promise<readonly Stored<ResourceOf<Type>>[]> {
    const query = new URLSearchParams({ ...params, _count: "1000" });
    const { entry = [] } = bundleSchema.parse(await this.#call("GET", `${type}?${query}`));
    return entry.map(({ resource }) => {
      if (!hasResourceType(resource, type)) throw new TypeError(`Not a ${type}`);
      return storedOf(resource);
    });
  }
}

/** The operator, and a project with the profiles that every test project borrows. */
let shared: Promise<{ readonly server: RealServer; readonly definitionsId: string }> | null = null;

async function prepare(url: string) {
  const server = await RealServer.signIn(url);
  const definitions = await server.create({
    resourceType: "Project",
    name: `definitions ${randomUUID()}`,
    strictMode: true,
    exportedResourceType: ["StructureDefinition"],
  });
  await Promise.all(
    readProfiles().map(async (rule) =>
      server.create({ ...toProfile(rule), meta: { project: definitions.id } }),
    ),
  );
  return { server, definitionsId: definitions.id };
}

async function realProject(url: string): Promise<Project> {
  shared ??= prepare(url);
  const { server, definitionsId } = await shared;
  const project = await server.create({
    resourceType: "Project",
    name: `test ${randomUUID()}`,
    ...readSettings().project,
    link: [{ project: { reference: `Project/${definitionsId}` } }],
    defaultProfile: defaultProfiles(),
  });
  const reference = { reference: `Project/${project.id}` };
  const within = <T extends Resource>(resource: T): T => ({
    ...resource,
    meta: { ...resource.meta, project: project.id },
  });
  const addClient = async (name: string, policy: AccessPolicy) => {
    const secret = randomBytes(24).toString("hex");
    const client = await server.create(within({ resourceType: "ClientApplication", name, secret }));
    const profile = { reference: `ClientApplication/${client.id}` };
    // Named after its client, so that looking a role's policy up by its name finds only that one.
    const { id } = await server.create(within({ ...policy, name: `client ${name}` }));
    await server.create(
      within({
        resourceType: "ProjectMembership",
        project: reference,
        user: profile,
        profile,
        admin: identities.some((identity) => identity === name && ADMINISTRATORS.has(identity)),
        accessPolicy: { reference: `AccessPolicy/${id}` },
      }),
    );
    return { id: client.id, secret };
  };
  await Promise.all(
    identities.map(async (identity) => {
      const { id, secret } = await addClient(identity, policyFor(identity));
      signInWith(identity, id, secret);
    }),
  );
  process.env.MEDPLUM_PROJECT_ID = project.id;
  process.env.MEDPLUM_PORTAL_CLIENT_ID = (await addClient("portal", policyFor("staff"))).id;
  const records: Records = {
    create: async (resource) => server.create(within(resource)),
    update: async (resource) => server.update(within(resource)),
    damage: async (resource) => server.update(within(unprofiled(resource))),
    all: async (type, params = {}) => server.search(type, { ...params, _project: project.id }),
  };
  return {
    records,
    async tokenWith(policy) {
      const { id, secret } = await addClient(`reader ${randomUUID()}`, policy);
      const answer = await real(new URL("oauth2/token", url), {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: id,
          client_secret: secret,
        }),
      });
      return tokenSchema.parse(await answer.json()).access_token;
    },
  };
}

const tokenSchema = z.object({ access_token: z.string() });

/** Settings that are the same for every test. The keys are fictional and used nowhere else. */
const SETTINGS = {
  WORKFLOW_COMMAND_HMAC_KEY: "fictional-command-signing-key-0123456789",
  INTAKE_SUBMISSION_KEY: "fictional-submission-signing-key-0123456789",
  RATE_LIMIT_HMAC_KEY: "fictional-rate-limit-key-0123456789abcdef",
  SESSION_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  SETUP_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString("base64"),
  PORTAL_BASE_URL: "https://portal.example.test",
  WGI_LOCAL_FIXTURES: "enabled",
} as const;

export interface EmptyServer {
  readonly url: string;
  /** The server's own administrator. */
  readonly operator: OperatorServer;
}

function resetEnvironment(): string | undefined {
  fault = null;
  local = null;
  forgetServiceTokens();
  forgetRevision();
  Object.assign(process.env, SETTINGS);
  resetTables();
  const pinned = process.env.MEDPLUM_TEST_BASE_URL;
  baseUrl = pinned ?? LOCAL_URL;
  process.env.MEDPLUM_BASE_URL = baseUrl;
  return pinned;
}

/** A server with nothing of this practice on it, for the tests of the operator's tool. */
export async function startEmptyServer(): Promise<EmptyServer> {
  const pinned = resetEnvironment();
  if (pinned === undefined) {
    const server = new LocalMedplum();
    local = server;
    return {
      url: baseUrl,
      operator: OperatorServer.withToken(baseUrl, server.tokenWith(undefined)),
    };
  }
  const operator = await OperatorServer.signIn(baseUrl, adminCredentials());
  return { url: baseUrl, operator };
}

/** A project that its operator just deployed, or whatever `fill` makes of it. */
export async function startMedplum(
  fill: (create: Create) => Promise<void> = async (create) => seedProject(create),
): Promise<TestMedplum> {
  const pinned = resetEnvironment();
  const { records, tokenWith } = pinned === undefined ? localProject() : await realProject(pinned);
  await fill(records.create);
  await Promise.all(ROLE_POLICIES.map(async (name) => records.create(policyFor(name))));
  return {
    records,
    interfere(next) {
      fault = next;
    },
    async during(next, work) {
      fault = next;
      try {
        return await work();
      } finally {
        fault = null;
      }
    },
    tokenAs: async (name) => tokenWith(policyFor(name)),
    async readerAs(name) {
      return readerFor(await tokenWith(policyFor(name)), 10_000);
    },
    async staff(role = "staff", name = "Robin Example") {
      const email = `${randomUUID().slice(0, 8)}@mock.com`;
      const person = await records.create({
        resourceType: "Practitioner",
        name: [{ text: name }],
        telecom: [{ system: "email", value: email }],
      });
      await records.create(
        toStaffAccess(person.id, {
          role,
          active: true,
          held: false,
          onboardedAt: "2027-01-04T14:00:00.000Z",
          signInsSince: null,
          change: null,
          setupEmail: null,
        }),
      );
      return { id: person.id, email, role };
    },
  };
}
