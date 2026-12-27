import { randomBytes, randomUUID } from "node:crypto";

import { z } from "zod";

import {
  credentialNames,
  forgetServiceTokens,
  SERVICE_IDENTITIES,
  WORKER_IDENTITIES,
} from "@/platform/medplum/clients";
import type { Identity } from "@/platform/medplum/clients";
import type {
  AccessPolicy,
  Resource,
  ResourceOf,
  ResourceType,
  Stored,
} from "@/platform/medplum/fhir";
import { recordCode } from "@/platform/medplum/fhir";
import { IDENTIFIER, PRACTICE, RECORD } from "@/platform/medplum/names";
import { forgetRevision } from "@/platform/medplum/revision";
import type { FhirReader } from "@/platform/medplum/search";
import { readerFor } from "@/platform/medplum/user-client";
import { toStaffAccess } from "@/platform/session/member";
import type { StaffRole } from "@/platform/session/roles";

import { LocalMedplum } from "../../medplum/local/server";
import { readPolicies } from "../../medplum/operator/definitions";
import { OperatorServer } from "../../medplum/operator/server";
import { resetTables } from "./tables";

/* A Medplum project for one test. The code under test reaches it the way it reaches the real one:
   through its settings, its credentials and `fetch`. In the unit tests an in-memory server in this
   process answers. In the integration workflow the pinned server does, and the same tests run
   against a new project of their own (MEDPLUM_TEST_BASE_URL). */

const LOCAL_URL = "http://127.0.0.1:1/";

/** Decides what becomes of one request: `forward` lets it through. */
export type Fault = (request: Request, forward: () => Promise<Response>) => Promise<Response>;

/** The stored records, as an administrator who may see and change everything. */
export interface Records {
  create<T extends Resource>(resource: T): Promise<Stored<T>>;
  update<T extends Resource>(resource: Stored<T>): Promise<Stored<T>>;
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
  readonly staff: (role?: StaffRole, name?: string) => Promise<TestStaff>;
  /** Reads what somebody with this access policy may see. */
  readonly readerAs: (policy: (typeof ROLE_POLICIES)[number]) => Promise<FhirReader>;
}

const policies = readPolicies();
/** The policies people sign in with, which the account worker looks up by name. */
const ROLE_POLICIES = ["staff", "portal-administrator"] as const;
/** The one identity whose membership administers the project. */
const ADMINISTRATOR: Identity = "account-worker";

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

const identities = [...SERVICE_IDENTITIES, ...WORKER_IDENTITIES];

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
    const admin = identity === ADMINISTRATOR;
    server.addClient(identity, { secret, policy: policyFor(identity), admin });
    signInWith(identity, identity, secret);
  }
  const records: Records = {
    create: async (resource) => storedOf(await server.admin.createResource(resource)),
    update: async (resource) => storedOf(await server.admin.updateResource(resource)),
    all: async (type, params = {}) => {
      const query = new URLSearchParams({ ...params, _count: "1000" });
      const found = await server.admin.searchType(type, query.toString());
      return found.map((resource) => storedOf(resource));
    },
  };
  return { records, tokenWith: async (policy) => Promise.resolve(server.tokenWith(policy)) };
}

let operator: Promise<OperatorServer> | null = null;

async function realProject(url: string): Promise<Project> {
  operator ??= OperatorServer.signIn(url, {
    email: process.env.MEDPLUM_TEST_ADMIN_EMAIL ?? "",
    password: process.env.MEDPLUM_TEST_ADMIN_PASSWORD ?? "",
  });
  const server = await operator;
  const project = await server.create({
    resourceType: "Project",
    name: `test ${randomUUID()}`,
    strictMode: true,
    features: ["transaction-bundles"],
    setting: [{ name: "mfaRequired", valueBoolean: true }],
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
        admin: name === ADMINISTRATOR,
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
    create: async (resource) => storedOf(await server.create(within(resource))),
    update: async (resource) => storedOf(await server.update(resource, within(resource))),
    all: async (type, params = {}) => {
      const found = await server.search(type, { ...params, _project: project.id });
      return found.map((resource) => storedOf(resource));
    },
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

export async function startMedplum(): Promise<TestMedplum> {
  fault = null;
  local = null;
  forgetServiceTokens();
  forgetRevision();
  Object.assign(process.env, SETTINGS);
  resetTables();
  const pinned = process.env.MEDPLUM_TEST_BASE_URL;
  baseUrl = pinned ?? LOCAL_URL;
  process.env.MEDPLUM_BASE_URL = baseUrl;
  const { records, tokenWith } = pinned === undefined ? localProject() : await realProject(pinned);
  const practice = [{ system: IDENTIFIER.practice, value: PRACTICE }];
  await records.create({
    resourceType: "Basic",
    code: recordCode(RECORD.revision),
    identifier: practice,
  });
  await records.create({
    resourceType: "Organization",
    name: "Fictional GI Practice",
    active: true,
    identifier: practice,
  });
  await Promise.all(ROLE_POLICIES.map(async (name) => records.create(policyFor(name))));
  return {
    records,
    interfere(next) {
      fault = next;
    },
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
