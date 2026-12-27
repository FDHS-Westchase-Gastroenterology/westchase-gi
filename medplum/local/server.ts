import { randomUUID } from "node:crypto";

import { getStatus, isResource, normalizeOperationOutcome, unauthorized } from "@medplum/core";
import { FhirRouter } from "@medplum/fhir-router";
import type { FhirRequest, HttpMethod } from "@medplum/fhir-router";
import type { AccessPolicy, OperationOutcome, Resource } from "@medplum/fhirtypes";

import { LocalRepository, LocalStore } from "./repository";

/* The parts of a Medplum server this app talks to, on this machine and in memory: the FHIR API
   behind access policies, and the sign-in endpoints. It holds fictional records for development and
   tests, and forgets them when the process ends. */

export interface Client {
  readonly secret: string;
  readonly policy: AccessPolicy | undefined;
}

interface Session {
  readonly policy: AccessPolicy | undefined;
  readonly expiresAt: number;
}

const TOKEN_SECONDS = 3600;

const json = (status: number, body: unknown, type = "application/fhir+json") =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": `${type}; charset=utf-8` },
  });

const outcome = (body: OperationOutcome) => json(getStatus(body), body);

/** A form body the way the server's parser reads it: a repeated name becomes a list. */
function fromForm(text: string): Record<string, string[] | string> {
  const form = new URLSearchParams(text);
  return Object.fromEntries(
    [...new Set(form.keys())].map((name) => {
      const values = form.getAll(name);
      return [name, values.length === 1 ? values[0] : values];
    }),
  );
}

function fromJson(text: string): unknown {
  const body: unknown = JSON.parse(text);
  return body;
}

function methodOf({ method }: Request): HttpMethod {
  if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") {
    return method;
  }
  return "GET";
}

/** Shaped like the server's token, because the SDK reads claims from it. Nothing trusts it. */
const makeToken = () =>
  [{ alg: "none" }, { login_id: randomUUID(), jti: randomUUID() }]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .concat("fictional")
    .join(".");

export class LocalMedplum {
  readonly store = new LocalStore();
  readonly #router = new FhirRouter();
  readonly #clients = new Map<string, Client>();
  readonly #sessions = new Map<string, Session>();
  /** The project feature a transaction depends on. Without it the server applies the entries it
   * can and still answers as if to a transaction. */
  transactions = true;

  /** The store as a server administrator sees it, for seeding and for looking at the result. */
  get admin(): LocalRepository {
    return new LocalRepository(this.store);
  }

  addClient(clientId: string, client: Client): void {
    this.#clients.set(clientId, client);
  }

  /** Signs an identity in without credentials and returns its access token. */
  tokenWith(policy: AccessPolicy | undefined, seconds = TOKEN_SECONDS): string {
    const token = makeToken();
    this.#sessions.set(token, { policy, expiresAt: Date.now() + seconds * 1000 });
    return token;
  }

  #session(request: Request): Session | null {
    const token = /^Bearer (.+)$/u.exec(request.headers.get("authorization") ?? "")?.[1];
    const session = token === undefined ? undefined : this.#sessions.get(token);
    return session !== undefined && session.expiresAt > Date.now() ? session : null;
  }

  /** Answers one request; `fetch` for whoever is pointed at this server. */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/healthcheck") return json(200, { ok: true, version: "5.3.1-local" });
    if (url.pathname === "/oauth2/token") return this.#token(await request.text());
    if (url.pathname.startsWith("/fhir/R4/") || url.pathname === "/fhir/R4") {
      return this.#fhir(request, url);
    }
    return json(404, { error: "not_found" }, "application/json");
  }

  #token(body: string): Response {
    const form = new URLSearchParams(body);
    const client = this.#clients.get(form.get("client_id") ?? "");
    if (
      form.get("grant_type") !== "client_credentials" ||
      client === undefined ||
      client.secret !== form.get("client_secret")
    ) {
      return json(400, { error: "invalid_request" }, "application/json");
    }
    return json(
      200,
      {
        token_type: "Bearer",
        expires_in: TOKEN_SECONDS,
        access_token: this.tokenWith(client.policy),
      },
      "application/json",
    );
  }

  async #fhir(request: Request, url: URL): Promise<Response> {
    const session = this.#session(request);
    if (session === null) return outcome(unauthorized);
    const text = await request.text();
    const isForm = request.headers.get("content-type")?.includes("urlencoded") === true;
    const fhirRequest: FhirRequest = {
      method: methodOf(request),
      url: url.pathname.slice("/fhir/R4".length) + url.search,
      pathname: "",
      params: {},
      query: {},
      headers: Object.fromEntries(request.headers),
      config: { transactions: this.transactions },
      body: text === "" ? undefined : isForm ? fromForm(text) : fromJson(text),
    };
    try {
      const repository = new LocalRepository(this.store, session.policy);
      const [result, resource] = await this.#router.handleRequest(fhirRequest, repository);
      return resource === undefined || !isResource(resource)
        ? outcome(result)
        : json(getStatus(result), resource satisfies Resource);
    } catch (error) {
      return outcome(normalizeOperationOutcome(error));
    }
  }
}
