import { randomBytes, randomUUID } from "node:crypto";

import {
  credentialNames,
  forgetServiceTokens,
  SERVICE_IDENTITIES,
  WORKER_IDENTITIES,
} from "@/platform/medplum/clients";
import type { Identity } from "@/platform/medplum/clients";
import type { Resource, ResourceOf, ResourceType, Stored } from "@/platform/medplum/fhir";
import { recordCode } from "@/platform/medplum/fhir";
import { IDENTIFIER, PRACTICE, RECORD } from "@/platform/medplum/names";
import { forgetRevision } from "@/platform/medplum/revision";
import { toStaffAccess } from "@/platform/session/member";
import type { StaffRole } from "@/platform/session/roles";

import { LocalMedplum } from "../../medplum/local/server";
import { OperatorServer } from "../../medplum/operator/server";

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

function localProject(): Records {
  const server = new LocalMedplum();
  local = server;
  for (const identity of identities) {
    const secret = `fictional-${identity}`;
    server.addClient(identity, { secret, policy: undefined });
    signInWith(identity, identity, secret);
  }
  return {
    create: async (resource) => storedOf(await server.admin.createResource(resource)),
    update: async (resource) => storedOf(await server.admin.updateResource(resource)),
    all: async (type, params = {}) => {
      const query = new URLSearchParams({ ...params, _count: "1000" });
      const found = await server.admin.searchType(type, query.toString());
      return found.map((resource) => storedOf(resource));
    },
  };
}

let operator: Promise<OperatorServer> | null = null;

async function realProject(url: string): Promise<Records> {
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
  });
  const reference = { reference: `Project/${project.id}` };
  const within = <T extends Resource>(resource: T): T => ({
    ...resource,
    meta: { ...resource.meta, project: project.id },
  });
  await Promise.all(
    identities.map(async (identity) => {
      const secret = randomBytes(24).toString("hex");
      const client = await server.create(
        within({ resourceType: "ClientApplication", name: identity, secret }),
      );
      const profile = { reference: `ClientApplication/${client.id}` };
      await server.create(
        within({
          resourceType: "ProjectMembership",
          project: reference,
          user: profile,
          profile,
        }),
      );
      signInWith(identity, client.id, secret);
    }),
  );
  return {
    create: async (resource) => storedOf(await server.create(within(resource))),
    update: async (resource) => storedOf(await server.update(resource, within(resource))),
    all: async (type, params = {}) => {
      const found = await server.search(type, { ...params, _project: project.id });
      return found.map((resource) => storedOf(resource));
    },
  };
}

export async function startMedplum(): Promise<TestMedplum> {
  fault = null;
  local = null;
  forgetServiceTokens();
  forgetRevision();
  process.env.WORKFLOW_COMMAND_HMAC_KEY = "fictional-command-signing-key-0123456789";
  process.env.WGI_LOCAL_FIXTURES = "enabled";
  const pinned = process.env.MEDPLUM_TEST_BASE_URL;
  baseUrl = pinned ?? LOCAL_URL;
  process.env.MEDPLUM_BASE_URL = baseUrl;
  const records = pinned === undefined ? localProject() : await realProject(pinned);
  await records.create({
    resourceType: "Basic",
    code: recordCode(RECORD.revision),
    identifier: [{ system: IDENTIFIER.practice, value: PRACTICE }],
  });
  return {
    records,
    interfere(next) {
      fault = next;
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
        }),
      );
      return { id: person.id, email, role };
    },
  };
}
