import { ClientStorage, MedplumClient, MemoryStorage } from "@medplum/core";
import type { Bundle, Project, Resource } from "@medplum/fhirtypes";

/* The operator's way into a Medplum server. It signs in with credentials that exist only while an
   operator holds them, and is no part of the web app or of any worker. */

export type OperatorCredentials =
  | { readonly clientId: string; readonly clientSecret: string }
  | { readonly email: string; readonly password: string; readonly projectId?: string };

export type StoredResource<T extends Resource = Resource> = T & {
  readonly id: string;
  readonly meta: { readonly versionId: string };
};

type ResourceOf<Type extends Resource["resourceType"]> = Extract<Resource, { resourceType: Type }>;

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

export class OperatorServer {
  readonly #client: MedplumClient;

  private constructor(client: MedplumClient) {
    this.#client = client;
  }

  static async signIn(baseUrl: string, credentials: OperatorCredentials): Promise<OperatorServer> {
    const client = new MedplumClient({
      baseUrl,
      cacheTime: 0,
      storage: new ClientStorage(new MemoryStorage()),
      fetch: globalThis.fetch,
    });
    if ("clientId" in credentials) {
      await client.startClientLogin(credentials.clientId, credentials.clientSecret);
      return new OperatorServer(client);
    }
    const login = await client.startLogin(credentials);
    if (login.code === undefined) throw new Error("The operator could not sign in");
    await client.processCode(login.code);
    return new OperatorServer(client);
  }

  get project(): Project | undefined {
    return this.#client.getProject();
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
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      const query = new URLSearchParams({
        ...params,
        _count: String(pageSize),
        _offset: String(offset),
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
      if (page.length < pageSize) return found;
    }
  }

  async create<T extends Resource>(resource: T): Promise<StoredResource<T>> {
    return stored<T>(await this.#client.createResource(resource));
  }

  /** Replaces the version that was read; a definition somebody else changed meanwhile stays. */
  async update<T extends Resource>(
    current: StoredResource<T>,
    next: T,
  ): Promise<StoredResource<T>> {
    const updated = await this.#client.updateResource(
      { ...next, id: current.id },
      { headers: { "If-Match": `W/"${current.meta.versionId}"` } },
    );
    return stored<T>(updated);
  }

  async remove(resource: StoredResource): Promise<void> {
    await this.#client.deleteResource(resource.resourceType, resource.id);
  }

  async history(resource: StoredResource): Promise<readonly Resource[]> {
    const bundle = await this.#client.readHistory(resource.resourceType, resource.id);
    return (bundle.entry ?? []).flatMap(({ resource: version }) =>
      version === undefined ? [] : [version],
    );
  }
}
