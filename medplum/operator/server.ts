import { ClientStorage, MedplumClient, MemoryStorage, OperationOutcomeError } from "@medplum/core";
import type { LoginAuthenticationResponse } from "@medplum/core";
import type { Bundle, Resource } from "@medplum/fhirtypes";
import { z } from "zod";

/* The operator's way into a Medplum server. It signs in with credentials that exist only while an
   operator holds them, and is no part of the web app or of any worker. */

export type OperatorCredentials =
  | { readonly clientId: string; readonly clientSecret: string }
  | {
      readonly email: string;
      readonly password: string;
      /** The current code of the operator's authenticator, once their account has one. */
      readonly code: string | null;
    };

export type StoredResource<T extends Resource = Resource> = T & {
  readonly id: string;
  readonly meta: { readonly versionId: string };
};

export type ResourceOf<Type extends Resource["resourceType"]> = Extract<
  Resource,
  { resourceType: Type }
>;

const isOfType = <Type extends Resource["resourceType"]>(
  resource: Resource | undefined,
  resourceType: Type,
): resource is ResourceOf<Type> => resource?.resourceType === resourceType;

function isStoredResource<T extends Resource>(resource: T): resource is StoredResource<T> {
  return resource.id !== undefined && resource.meta?.versionId !== undefined;
}

function stored<T extends Resource>(resource: T): StoredResource<T> {
  if (!isStoredResource(resource)) throw new Error(`${resource.resourceType} has no version`);
  return resource;
}

const PAGE = 200;

const tokenSchema = z.object({ access_token: z.string().min(1) });

const connect = (baseUrl: string, accessToken?: string) =>
  new MedplumClient({
    baseUrl,
    accessToken,
    cacheTime: 0,
    // A write that is sent again could be made twice.
    maxRetries: 0,
    logLevel: "none",
    storage: new ClientStorage(new MemoryStorage()),
    fetch: globalThis.fetch,
  });

export class OperatorServer {
  readonly #client: MedplumClient;
  /** The one project a server administrator works on. A project's own sign-in sees no other. */
  readonly #projectId: string | null;

  private constructor(client: MedplumClient, projectId: string | null) {
    this.#client = client;
    this.#projectId = projectId;
  }

  static async signIn(baseUrl: string, credentials: OperatorCredentials): Promise<OperatorServer> {
    if ("clientId" in credentials) {
      const { clientId, clientSecret } = credentials;
      const response = await fetch(new URL("oauth2/token", baseUrl), {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: clientId,
          client_secret: clientSecret,
        }),
        cache: "no-store",
      });
      const answer: unknown = await response.json();
      if (!response.ok) throw new Error("The server did not take these credentials");
      return OperatorServer.withToken(baseUrl, tokenSchema.parse(answer).access_token);
    }
    const client = connect(baseUrl);
    const { email, password, code } = credentials;
    let login = await client.startLogin({ email, password });
    if (login.mfaRequired === true) {
      if (code === null) throw new Error("This account needs its authenticator code");
      const proof = { login: login.login, token: code };
      login = await client.post<LoginAuthenticationResponse>("auth/mfa/verify", proof);
    }
    if (login.code === undefined) throw new Error("The operator could not sign in");
    await client.processCode(login.code);
    return new OperatorServer(client, null);
  }

  /** Works with a sign-in that was made some other way. */
  static withToken(baseUrl: string, accessToken: string): OperatorServer {
    return new OperatorServer(connect(baseUrl, accessToken), null);
  }

  /** The same sign-in, for the records of one project only. */
  inProject(projectId: string): OperatorServer {
    return new OperatorServer(this.#client, projectId);
  }

  /** Ends the sign-in, so that its token is worth nothing once the job is done. */
  async signOut(): Promise<void> {
    await this.#client.signOut();
  }

  /** The token of this sign-in, for calls the SDK has no words for. */
  get accessToken(): string {
    return this.#client.getAccessToken() ?? "";
  }

  /** Everything of a type that matches, page after page. */
  async search<Type extends Resource["resourceType"]>(
    resourceType: Type,
    params: Readonly<Record<string, string>> = {},
  ): Promise<readonly StoredResource<ResourceOf<Type>>[]> {
    const found: StoredResource<ResourceOf<Type>>[] = [];
    // A project is not one of its own records.
    const isScoped = this.#projectId !== null && resourceType !== "Project";
    for (let offset = 0; ; offset += PAGE) {
      const query = new URLSearchParams({
        ...params,
        ...(isScoped ? { _project: this.#projectId } : {}),
        _count: String(PAGE),
        _offset: String(offset),
        _sort: "_lastUpdated",
      });
      // Each page is asked for only when the one before it was full.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const bundle: Bundle = await this.#client.get(`fhir/R4/${resourceType}?${query.toString()}`, {
        cache: "no-store",
      });
      const page = (bundle.entry ?? []).flatMap(({ resource }) =>
        isOfType(resource, resourceType) ? [stored(resource)] : [],
      );
      found.push(...page);
      if (page.length < PAGE) return found;
    }
  }

  /** Whether records of a type can be found by a parameter, which takes its index to be there. */
  async canSearch(resourceType: string, parameter: string): Promise<boolean> {
    const query = new URLSearchParams({ [`${parameter}:missing`]: "false", _count: "1" });
    try {
      await this.#client.get(`fhir/R4/${resourceType}?${query.toString()}`, { cache: "no-store" });
      return true;
    } catch (error) {
      if (error instanceof OperationOutcomeError) return false;
      throw error;
    }
  }

  async read<Type extends Resource["resourceType"]>(
    resourceType: Type,
    id: string,
  ): Promise<StoredResource<ResourceOf<Type>>> {
    const resource: Resource = await this.#client.get(`fhir/R4/${resourceType}/${id}`, {
      cache: "no-store",
    });
    if (!isOfType(resource, resourceType)) throw new Error(`Not a ${resourceType}`);
    return stored(resource);
  }

  #placed<T extends Resource>(resource: T): T {
    return this.#projectId === null || resource.resourceType === "Project"
      ? resource
      : { ...resource, meta: { ...resource.meta, project: this.#projectId } };
  }

  async create<T extends Resource>(resource: T): Promise<StoredResource<T>> {
    return stored<T>(await this.#client.createResource(this.#placed(resource)));
  }

  /** Replaces the version that was read; a definition somebody else changed meanwhile stays. */
  async update<T extends Resource>(
    current: StoredResource<T>,
    next: T,
  ): Promise<StoredResource<T>> {
    const updated = await this.#client.updateResource(
      { ...this.#placed(next), id: current.id },
      { headers: { "If-Match": `W/"${current.meta.versionId}"` } },
    );
    return stored<T>(updated);
  }

  async remove(resource: StoredResource): Promise<void> {
    await this.#client.deleteResource(resource.resourceType, resource.id);
  }
}
