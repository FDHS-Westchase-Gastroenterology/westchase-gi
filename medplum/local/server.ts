import { randomUUID } from "node:crypto";

import {
  allOk,
  forbidden,
  getStatus,
  isOperationOutcome,
  isResource,
  normalizeOperationOutcome,
  notFound,
  unauthorized,
} from "@medplum/core";
import { FhirRouter } from "@medplum/fhir-router";
import type { FhirRequest, HttpMethod } from "@medplum/fhir-router";
import type { AccessPolicy, OperationOutcome, Resource } from "@medplum/fhirtypes";

import { LocalAccounts } from "./accounts";
import { findOpenings } from "./find";
import { LocalRepository, LocalStore } from "./repository";

/* The parts of a Medplum server this app talks to, on this machine and in memory: the FHIR API
   behind access policies, and the sign-in endpoints. It holds fictional records for development and
   tests, and forgets them when the process ends. */

interface Client {
  readonly secret: string;
  readonly policy: AccessPolicy | undefined;
  /** Whether its membership administers the project. */
  readonly admin?: boolean;
}

/** What a request may do. */
interface Caller {
  readonly policy: AccessPolicy | undefined;
  readonly admin: boolean;
  /** The record it signs in as. */
  readonly author: string;
}

interface Session extends Caller {
  readonly expiresAt: number;
  /** The person's sign-in, which can be ended before the token is. */
  readonly loginId: string | null;
}

const TOKEN_SECONDS = 3600;

/** What only a project's administrator sees, whatever a policy says. */
const ADMINISTERED: NonNullable<AccessPolicy["resource"]> = [
  { resourceType: "AccessPolicy" },
  {
    resourceType: "Project",
    hiddenFields: ["superAdmin", "systemSecret", "strictMode"],
    interaction: ["read", "vread", "search", "history"],
  },
  { resourceType: "ProjectMembership" },
  { resourceType: "User", hiddenFields: ["passwordHash", "mfaSecret"] },
  { resourceType: "UserSecurityRequest", interaction: ["read", "vread", "search", "history"] },
];

/** The policy that counts for a caller. Without one, a caller may do everything. */
function effective({ policy, admin }: Caller): AccessPolicy | undefined {
  if (policy === undefined) return undefined;
  const ordinary = (policy.resource ?? []).filter(
    ({ resourceType }) => !ADMINISTERED.some((entry) => entry.resourceType === resourceType),
  );
  return { ...policy, resource: [...ordinary, ...(admin ? ADMINISTERED : [])] };
}

const json = (status: number, body: unknown, type = "application/fhir+json") =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": `${type}; charset=utf-8` },
  });

const outcome = (body: OperationOutcome) => json(getStatus(body), body);

const answer = (body: unknown) =>
  isOperationOutcome(body) ? outcome(body) : json(200, body, "application/json");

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
  readonly accounts: LocalAccounts;
  /** How long a person's access token works; short in the tests that wait for one to run out. */
  userTokenSeconds = TOKEN_SECONDS;
  /** The project feature a transaction depends on. Without it the server applies the entries it
   * can and still answers as if to a transaction. */
  transactions = true;

  constructor(projectId?: string) {
    this.accounts = new LocalAccounts(() => this.admin, projectId);
  }

  readonly #from = (author: string) => ({ author, project: this.accounts.projectId });

  /** The store as a server administrator sees it, for seeding and for looking at the result. */
  get admin(): LocalRepository {
    return new LocalRepository(this.store, this.#from("system"));
  }

  addClient(clientId: string, client: Client): void {
    this.#clients.set(clientId, client);
  }

  /** Signs an identity in without credentials and returns its access token. */
  tokenWith(policy: AccessPolicy | undefined, seconds = TOKEN_SECONDS): string {
    return this.#open({ policy, admin: false, author: "system" }, seconds, null);
  }

  #open(caller: Caller, seconds: number, loginId: string | null): string {
    const token = makeToken();
    const expiresAt = Date.now() + seconds * 1000;
    this.#sessions.set(token, { ...caller, loginId, expiresAt });
    return token;
  }

  /** Who a request comes from, as they are now, or null when its token is worth nothing. */
  async #caller(request: Request): Promise<(Caller & { loginId: string | null }) | null> {
    const token = /^Bearer (.+)$/u.exec(request.headers.get("authorization") ?? "")?.[1];
    const session = token === undefined ? undefined : this.#sessions.get(token);
    if (session === undefined || session.expiresAt <= Date.now()) return null;
    return session.loginId === null ? session : this.accounts.sessionOf(session.loginId);
  }

  /** Answers one request; `fetch` for whoever is pointed at this server. */
  async handle(request: Request, store: LocalStore = this.store): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/healthcheck") return json(200, { ok: true, version: "5.3.1-local" });
      if (url.pathname === "/oauth2/token") return await this.#token(await request.text());
      if (url.pathname.startsWith("/fhir/R4/") || url.pathname === "/fhir/R4") {
        return await this.#fhir(request, url, store);
      }
      return answer(await this.#account(request, url.pathname));
    } catch (error) {
      return outcome(normalizeOperationOutcome(error));
    }
  }

  /** The endpoints about accounts. What none of them answers does not exist. */
  async #account(request: Request, path: string): Promise<unknown> {
    const text = await request.text();
    const body = text === "" ? undefined : fromJson(text);
    if (path === "/auth/login") return this.accounts.signIn(body);
    if (path === "/auth/mfa/verify") return this.accounts.prove(body);
    if (path === "/auth/resetpassword") return this.accounts.askForReset(body);
    if (path === "/auth/setpassword") return this.accounts.choosePassword(body);
    const caller = await this.#caller(request);
    if (caller === null) return unauthorized;
    if (path === "/oauth2/logout") {
      if (caller.loginId !== null) this.accounts.revoke(caller.loginId);
      return allOk;
    }
    const administered = /^\/admin\/projects\/(.+)$/u.exec(path)?.[1];
    if (administered === undefined) return notFound;
    return caller.admin
      ? this.accounts.administer(methodOf(request), administered, body)
      : forbidden;
  }

  async #clientWith(clientId: string, secret: string): Promise<Caller | null> {
    const client = this.#clients.get(clientId);
    const author = `ClientApplication/${clientId}`;
    if (client === undefined) {
      const deployed = await this.accounts.clientOf(clientId, secret);
      return deployed === null ? null : { ...deployed, author };
    }
    return client.secret === secret
      ? { policy: client.policy, admin: client.admin === true, author }
      : null;
  }

  async #token(body: string): Promise<Response> {
    const form = new URLSearchParams(body);
    if (form.get("grant_type") !== "client_credentials") {
      const login = this.accounts.redeem(form);
      const caller = login === null ? null : await this.accounts.sessionOf(login.id);
      if (login === null || caller === null) {
        return json(400, { error: "invalid_request" }, "application/json");
      }
      const token = this.#open(caller, this.userTokenSeconds, login.id);
      return answer(await this.accounts.answerFor(login, token, this.userTokenSeconds));
    }
    const caller = await this.#clientWith(
      form.get("client_id") ?? "",
      form.get("client_secret") ?? "",
    );
    if (caller === null) return json(400, { error: "invalid_request" }, "application/json");
    return answer({
      token_type: "Bearer",
      expires_in: TOKEN_SECONDS,
      access_token: this.#open(caller, TOKEN_SECONDS, null),
    });
  }

  async #fhir(request: Request, url: URL, store: LocalStore): Promise<Response> {
    const caller = await this.#caller(request);
    if (caller === null) return outcome(unauthorized);
    // Only a project's administrator may act for somebody else.
    if (request.headers.has("x-medplum-on-behalf-of") && !caller.admin) return outcome(forbidden);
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
    const repository = new LocalRepository(store, this.#from(caller.author), effective(caller));
    if (url.pathname === "/fhir/R4/Appointment/$find") {
      const found = await findOpenings(url.searchParams, {
        read: async (reference) => repository.readReference({ reference }),
        slots: async (scheduleIds, { from, until }) =>
          repository.searchType(
            "Slot",
            new URLSearchParams({
              schedule: scheduleIds.map((id) => `Schedule/${id}`).join(","),
              status: "free,busy,busy-tentative,busy-unavailable",
              start: `lt${new Date(until).toISOString()}`,
              end: `gt${new Date(from).toISOString()}`,
              _count: "1000",
            }).toString(),
          ),
      });
      return json(200, found);
    }
    const [result, resource] = await this.#router.handleRequest(fhirRequest, repository);
    return resource === undefined || !isResource(resource)
      ? outcome(result)
      : json(getStatus(result), resource satisfies Resource);
  }
}
