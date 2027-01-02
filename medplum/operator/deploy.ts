import { randomBytes } from "node:crypto";

import type { Basic, ClientApplication, Project, Resource } from "@medplum/fhirtypes";

import {
  ADMINISTRATORS,
  credentialNames,
  OPERATOR_IDENTITIES,
  SERVICE_IDENTITIES,
  WORKER_IDENTITIES,
} from "@/platform/medplum/clients";
import type { Identity } from "@/platform/medplum/clients";
import {
  extInstant,
  instantIn,
  otherExtensions,
  recordCode,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import { FHIR_BASE, IDENTIFIER, PRACTICE, RECORD } from "@/platform/medplum/names";

import {
  allDefinitions,
  defaultProfiles,
  deployedWith,
  essence,
  readManifest,
  readPolicies,
  readSettings,
} from "./definitions";
import type { OperatorServer, ResourceOf, StoredResource } from "./server";

/* Brings one project to what this folder says. Every step looks first and changes only what
   differs, so a deployment that broke off is simply run again. Once the practice has a revision,
   a deployment changes nothing unless writes are held, and it never opens them. */

/** The identities a project has all the time. The others are let in for one task. */
export const STANDING: readonly Identity[] = [...SERVICE_IDENTITIES, ...WORKER_IDENTITIES];
export const ON_CALL: readonly Identity[] = OPERATOR_IDENTITIES;
export const ALL_IDENTITIES: readonly Identity[] = [...STANDING, ...ON_CALL];

/** The client people sign in through. It has no secret and no membership, so it is nobody itself. */
export const PORTAL_CLIENT = "portal";
/** The policy of whoever was given none: it allows nothing. */
export const NOBODY = "nobody";

const MEMBER_KINDS = [
  "Admin",
  "Bot",
  "ClientApplication",
  "Patient",
  "Practitioner",
  "RelatedPerson",
] as const;

export interface Outcome {
  readonly created: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
}

/** Receives each new credential once. It is kept nowhere else and can't be read again. */
export type Keep = (name: string, value: string) => void;

/** Makes changes and remembers them, or only says which ones it would make. */
class Work {
  readonly created: string[] = [];
  readonly changed: string[] = [];
  readonly removed: string[] = [];
  readonly #server: OperatorServer;
  readonly #isRehearsal: boolean;

  constructor(server: OperatorServer, isRehearsal: boolean) {
    this.#server = server;
    this.#isRehearsal = isRehearsal;
  }

  get isEmpty(): boolean {
    return this.created.length + this.changed.length + this.removed.length === 0;
  }

  async create<T extends Resource>(label: string, resource: T): Promise<StoredResource<T>> {
    this.created.push(label);
    if (this.#isRehearsal) {
      return { ...resource, id: `new ${label}`, meta: { versionId: "new", lastUpdated: "" } };
    }
    return this.#server.create(resource);
  }

  async change<T extends Resource>(
    label: string,
    current: StoredResource<T>,
    next: T,
  ): Promise<StoredResource<T>> {
    if (essence(current) === essence(next)) return current;
    this.changed.push(label);
    return this.#isRehearsal ? current : this.#server.update(current, next);
  }

  async remove(label: string, resource: StoredResource): Promise<void> {
    this.removed.push(label);
    if (!this.#isRehearsal) await this.#server.remove(resource);
  }

  /** Makes sure there is exactly one, and that it says this. */
  async keep<T extends Resource>(
    label: string,
    found: readonly StoredResource<T>[],
    wanted: T,
  ): Promise<StoredResource<T>> {
    if (found.length > 1) throw new Error(`There is more than one ${label}`);
    const current = found.at(0);
    return current === undefined
      ? this.create(label, wanted)
      : this.change(label, current, { ...wanted, id: current.id, meta: current.meta });
  }
}

const BATCH = 8;

/** Works through a list a few at a time, so that a deployment never crowds out the portal. */
export async function inBatches<Item>(
  items: readonly Item[],
  work: (item: Item) => Promise<unknown>,
): Promise<void> {
  for (let start = 0; start < items.length; start += BATCH) {
    // The next few start only once these are done.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await Promise.all(items.slice(start, start + BATCH).map(async (item) => work(item)));
  }
}

const DEFINITION_TYPES = ["CodeSystem", "Questionnaire", "StructureDefinition"] as const;

/** What a project has under this practice's own addresses, by address. */
export async function readDefinitions(
  server: OperatorServer,
): Promise<
  ReadonlyMap<
    string,
    readonly StoredResource<ResourceOf<"CodeSystem" | "Questionnaire" | "StructureDefinition">>[]
  >
> {
  const pages = await Promise.all(DEFINITION_TYPES.map(async (type) => server.search(type)));
  return Map.groupBy(
    pages.flat().filter(({ url }) => url?.startsWith(`${FHIR_BASE}/`) === true),
    ({ url }) => url ?? "",
  );
}

export const wantedDefinitions = () =>
  new Map(allDefinitions().map((definition) => [definition.url ?? "", definition]));

async function deployDefinitions(server: OperatorServer, work: Work): Promise<void> {
  const found = await readDefinitions(server);
  const wanted = wantedDefinitions();
  await inBatches([...wanted], async ([url, definition]) =>
    work.keep(url, found.get(url) ?? [], definition),
  );
  const retired = [...found].filter(([url]) => !wanted.has(url));
  await inBatches(
    retired.flatMap(([url, definitions]) => definitions.map((definition) => ({ url, definition }))),
    async ({ url, definition }) => work.remove(url, definition),
  );
}

async function deployPolicies(server: OperatorServer, work: Work) {
  const found = Map.groupBy(await server.search("AccessPolicy"), ({ name }) => name);
  const ids = new Map<string, string>();
  await inBatches([...readPolicies()], async ([name, policy]) => {
    ids.set(name, (await work.keep(`policy ${name}`, found.get(name) ?? [], policy)).id);
  });
  return (name: string) => {
    const id = ids.get(name);
    if (id === undefined) throw new Error(`There is no ${name} policy`);
    return refTo("AccessPolicy", id);
  };
}
type PolicyNamed = Awaited<ReturnType<typeof deployPolicies>>;

/** The project's own settings, as medplum/settings.json and the deployed policies make them. */
export const projectSettings = (nobody: ReturnType<PolicyNamed>) =>
  ({
    ...readSettings().project,
    defaultProfile: defaultProfiles(),
    defaultAccessPolicies: MEMBER_KINDS.map((profileType) => ({
      profileType,
      accessPolicy: nobody,
    })),
  }) satisfies Partial<Project>;

export const portalClient = (): ClientApplication => ({
  resourceType: "ClientApplication",
  name: PORTAL_CLIENT,
  status: "active",
  pkceOptional: false,
  ...readSettings().portal,
});

async function readProject(server: OperatorServer, projectId: string) {
  const project = (await server.search("Project", { _id: projectId })).at(0);
  if (project === undefined) throw new Error("There is no such project");
  return project;
}

/** The practice's revision, or null before the first deployment. */
export async function findRevision(server: OperatorServer) {
  const found = await server.search("Basic", { identifier: `${IDENTIFIER.practice}|${PRACTICE}` });
  if (found.length > 1) throw new Error("There is more than one practice revision");
  return found.at(0) ?? null;
}

/** Whether the project was last deployed with exactly these definitions. */
export function isCurrent(revision: Basic): boolean {
  const { version, digest } = readManifest();
  return (
    stringIn(revision, "definitions-digest") === digest &&
    stringIn(revision, "definitions-version") === version
  );
}

/** Since when writes are held, or null while they are open. */
export const heldSince = (revision: Basic) => instantIn(revision, "writes-held-at");

/** Gives an identity its client and its membership, and a new secret when it needs one. */
async function admit(
  { server, work, keep }: { server: OperatorServer; work: Work; keep: Keep },
  {
    identity,
    projectId,
    policy,
  }: { identity: Identity; projectId: string; policy: ReturnType<PolicyNamed> },
  renew: boolean,
): Promise<void> {
  const clients = await server.search("ClientApplication", { "name:exact": identity });
  if (clients.length > 1) throw new Error(`There is more than one ${identity} client`);
  const names = credentialNames(identity);
  const current = clients.at(0);
  const renewed = () => {
    const secret = randomBytes(32).toString("hex");
    keep(names.clientSecret, secret);
    return { secret, retiringSecret: undefined };
  };
  const wanted = { resourceType: "ClientApplication", name: identity, status: "active" } as const;
  const client =
    current === undefined
      ? await work.create(`client ${identity}`, { ...wanted, ...renewed() })
      : await work.change(`client ${identity}`, current, {
          ...current,
          ...wanted,
          ...(renew ? renewed() : {}),
        });
  if (current === undefined || renew) keep(names.clientId, client.id);
  const self = refTo("ClientApplication", client.id);
  const memberships =
    current === undefined
      ? []
      : await server.search("ProjectMembership", { profile: `ClientApplication/${client.id}` });
  await work.keep(`membership of ${identity}`, memberships, {
    ...memberships.at(0),
    resourceType: "ProjectMembership",
    project: refTo("Project", projectId),
    user: self,
    profile: self,
    active: true,
    admin: ADMINISTRATORS.has(identity),
    accessPolicy: policy,
    access: undefined,
  });
}

interface Deployment {
  readonly server: OperatorServer;
  readonly projectId: string;
  /** The practice's name, for the record a first deployment makes of it. */
  readonly practiceName: string;
  readonly keep: Keep;
  readonly now: Date;
}

async function run(
  { server: everywhere, projectId, practiceName, now, ...rest }: Deployment,
  isRehearsal: boolean,
): Promise<Outcome> {
  const keep: Keep = isRehearsal ? () => undefined : rest.keep;
  const server = everywhere.inProject(projectId);
  const work = new Work(server, isRehearsal);
  const project = await readProject(server, projectId);
  await deployDefinitions(server, work);
  const policyNamed = await deployPolicies(server, work);
  await work.change("project settings", project, {
    ...project,
    ...projectSettings(policyNamed(NOBODY)),
  });
  const portal = await server.search("ClientApplication", { "name:exact": PORTAL_CLIENT });
  const { id: portalId } = await work.keep("client portal", portal, portalClient());
  if (portal.length === 0) {
    keep("MEDPLUM_PROJECT_ID", projectId);
    keep("MEDPLUM_PORTAL_CLIENT_ID", portalId);
  }
  const admission = { server, work, keep };
  await inBatches(STANDING, async (identity) =>
    admit(admission, { identity, projectId, policy: policyNamed(identity) }, false),
  );
  const identifier = [{ system: IDENTIFIER.practice, value: PRACTICE }];
  const practices = await server.search("Organization", {
    identifier: `${IDENTIFIER.practice}|${PRACTICE}`,
  });
  if (practices.length === 0) {
    await work.create("practice", {
      resourceType: "Organization",
      name: practiceName,
      active: true,
      identifier,
    });
  }
  // Last of all: a project that says which definitions it has does have them.
  const revision = await findRevision(server);
  if (revision === null) {
    await work.create("practice revision", {
      resourceType: "Basic",
      code: recordCode(RECORD.revision),
      identifier,
      extension: [
        ...deployedWith(readManifest(), now),
        ...extInstant("writes-held-at", now.toISOString()),
      ],
    });
  } else if (!work.isEmpty || !isCurrent(revision)) {
    await work.change("practice revision", revision, {
      ...revision,
      extension: [
        ...otherExtensions(revision, ["definitions-version", "definitions-digest", "deployed-at"]),
        ...deployedWith(readManifest(), now),
      ],
    });
  }
  const { created, changed, removed } = work;
  return { created, changed, removed };
}

/** Says what a deployment would change, and changes nothing. */
export async function rehearse(deployment: Deployment): Promise<Outcome> {
  return run(deployment, true);
}

/** Deploys what is in this folder. A project in use has to have its writes held first. */
export async function deploy(deployment: Deployment): Promise<Outcome> {
  const revision = await findRevision(deployment.server.inProject(deployment.projectId));
  if (revision !== null && heldSince(revision) === null) {
    const { created, changed, removed } = await rehearse(deployment);
    const isSame = created.length + changed.length + removed.length === 0;
    if (!isSame) throw new Error("Hold writes before changing a project that is in use");
  }
  return run(deployment, false);
}

async function readRevision(server: OperatorServer) {
  const revision = await findRevision(server);
  if (revision === null) throw new Error("This project has not been deployed yet");
  return revision;
}

/**
 * Closes the practice for writes. Commands that are under way still finish or fail as a whole:
 * this moves the same record on that each of them has to.
 */
export async function holdWrites(server: OperatorServer, now: Date): Promise<string> {
  const revision = await readRevision(server);
  const since = heldSince(revision);
  if (since !== null) return since;
  const at = now.toISOString();
  await server.update(revision, {
    ...revision,
    extension: [...(revision.extension ?? []), ...extInstant("writes-held-at", at)],
  });
  return at;
}

/** What stands on the revision only while writes are held. An import ends when the portal is used:
 * from then on, the project and the export rightly say different things. */
const UNTIL_OPEN = ["writes-held-at", "import-source", "import-verified-at"];

/** Opens the practice for writes again. Whoever calls this has checked the project first. */
export async function openWrites(server: OperatorServer): Promise<void> {
  const revision = await readRevision(server);
  if (heldSince(revision) === null) return;
  await server.update(revision, {
    ...revision,
    extension: [...otherExtensions(revision, UNTIL_OPEN)],
  });
}

/** Lets an identity in with a new secret: one that is only on call, or one whose secret is lost. */
export async function grant(
  { server: everywhere, projectId, keep }: Omit<Deployment, "now" | "practiceName">,
  identity: Identity,
): Promise<void> {
  const server = everywhere.inProject(projectId);
  const policy = (await server.search("AccessPolicy", { "name:exact": identity })).at(0);
  if (policy === undefined) throw new Error(`Deploy first: there is no ${identity} policy`);
  const access = { identity, projectId, policy: refTo("AccessPolicy", policy.id) };
  await admit({ server, work: new Work(server, false), keep }, access, true);
}

/** Ends the access of an identity, or of a client nobody knows, by its name. */
export async function revoke(server: OperatorServer, name: string): Promise<boolean> {
  const clients = await server.search("ClientApplication", { "name:exact": name });
  await inBatches(clients, async (client) => {
    const self = { profile: `ClientApplication/${client.id}` };
    const memberships = await server.search("ProjectMembership", self);
    // Without a membership its secret opens nothing, so that goes first.
    await inBatches(memberships, async (membership) => server.remove(membership));
    await server.remove(client);
  });
  return clients.length > 0;
}
