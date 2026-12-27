import "server-only";

import { ClientStorage, MedplumClient, MemoryStorage } from "@medplum/core";

import { boundedFetch, PAGE_READ_DEADLINE_MS } from "@/platform/http/bounded-reads";

import { MedplumFailure } from "./failure";
import { hasResourceType } from "./fhir";
import type { Bundle } from "./fhir";

/* The one place an SDK client is built. Its caches, retries, batching and logging are all off:
   a cached answer could decide a booking, a repeated write could make two, and a logged request
   could name a patient. */

export interface ConnectionOptions {
  readonly baseUrl: string;
  readonly accessToken: string;
  readonly readDeadlineMs?: number;
  readonly writeDeadlineMs?: number;
  /** What sends the request; the platform's `fetch` outside tests. */
  readonly send?: typeof fetch;
}

const FORM = "application/x-www-form-urlencoded";

/** Refuses a body that is not the JSON it says it is, before the SDK can print part of it. */
function checkedBodies(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await send(input, init);
    if (response.headers.get("content-type")?.includes("json") !== true) return response;
    const body = await response.text();
    try {
      JSON.parse(body);
    } catch {
      throw new MedplumFailure("ambiguous", response.status);
    }
    return new Response(body === "" ? null : body, {
      status: response.status,
      statusText: response.statusText,
      headers: { "content-type": response.headers.get("content-type") ?? FORM },
    });
  };
}

/** A FHIR API as one identity sees it. It sends requests and checks their shape; nothing more. */
export class MedplumConnection {
  readonly #client: MedplumClient;

  constructor({
    baseUrl,
    accessToken,
    readDeadlineMs = PAGE_READ_DEADLINE_MS,
    writeDeadlineMs,
    send,
  }: ConnectionOptions) {
    this.#client = new MedplumClient({
      baseUrl,
      accessToken,
      cacheTime: 0,
      maxRetries: 0,
      logLevel: "none",
      storage: new ClientStorage(new MemoryStorage()),
      fetch: checkedBodies(boundedFetch(readDeadlineMs, { writeDeadlineMs, send })),
    });
  }

  /** `GET <type>/<id>/_history` or `.../_history/<version>`: rows that never change. */
  async getFhir(path: string): Promise<unknown> {
    const body: unknown = await this.#client.get(`fhir/R4/${path}`, { maxRetries: 0 });
    return body;
  }

  /** `POST <type>/_search`: nothing searched for is ever part of a URL. */
  async postSearch(resourceType: string, params: URLSearchParams): Promise<Bundle> {
    const body: unknown = await this.#client.post(
      `fhir/R4/${resourceType}/_search`,
      params.toString(),
      FORM,
      { maxRetries: 0 },
    );
    if (!hasResourceType(body, "Bundle")) throw new MedplumFailure("unavailable");
    return body;
  }

  /** `POST /`: one synchronous transaction. */
  async postBundle(bundle: Bundle): Promise<unknown> {
    const body: unknown = await this.#client.executeBatch(bundle, { maxRetries: 0 });
    return body;
  }
}
