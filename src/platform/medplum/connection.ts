import "server-only";

import {
  ClientStorage,
  getStatus,
  isOperationOutcome,
  MedplumClient,
  MemoryStorage,
} from "@medplum/core";

import { boundedFetch, PAGE_READ_DEADLINE_MS } from "@/platform/http/bounded-reads";
import { isVercelPreview } from "@/platform/preview/environment";
import { previewFetch } from "@/platform/preview/runtime";

import { MedplumFailure } from "./failure";
import { hasResourceType } from "./fhir";
import type { Bundle } from "./fhir";

/* The one place an SDK client is built. Its caches, retries, batching and logging are all off:
   a cached answer could decide a booking, a repeated write could make two, and a logged request
   could name a patient. */

interface ConnectionOptions {
  readonly baseUrl: string;
  readonly accessToken: string;
  readonly readDeadlineMs?: number;
  readonly writeDeadlineMs?: number;
  /** What sends the request; the platform's `fetch` outside tests. */
  readonly send?: typeof fetch;
}

const FORM = "application/x-www-form-urlencoded";

function parsed(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/**
 * Lets through only what the Medplum server itself said. The SDK reads any other error, such as
 * the load balancer's page for a server that is gone, as a refusal, though a write may have gone
 * through; and it would print part of a body that is not the JSON it says it is.
 */
function checkedAnswers(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await send(input, init);
    const contentType = response.headers.get("content-type") ?? "";
    if (response.ok && !contentType.includes("json")) return response;
    const body = await response.text();
    const answer = parsed(body);
    const isUsable = response.ok
      ? answer !== undefined
      : isOperationOutcome(answer) && getStatus(answer) === response.status;
    if (!isUsable) throw new MedplumFailure("ambiguous", response.status);
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: { "content-type": contentType },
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
    const transport = isVercelPreview() ? previewFetch(accessToken) : send;
    this.#client = new MedplumClient({
      baseUrl,
      accessToken,
      cacheTime: 0,
      maxRetries: 0,
      logLevel: "none",
      storage: new ClientStorage(new MemoryStorage()),
      fetch: checkedAnswers(boundedFetch(readDeadlineMs, { writeDeadlineMs, send: transport })),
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
