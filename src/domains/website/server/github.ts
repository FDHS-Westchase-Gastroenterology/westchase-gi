import "server-only";

import { createPrivateKey, sign as signBytes } from "node:crypto";
import type { KeyObject } from "node:crypto";

import { z } from "zod";

import {
  GITHUB_ACCOUNT,
  GITHUB_OWNER_ID,
  GITHUB_REPOSITORY_ID,
  GITHUB_REPOSITORY_NAME,
} from "@/domains/website/contract/github-bridge";
import type {
  BridgeCommand,
  BridgeReply,
  GitHubMaintainer,
  GitHubMaintainerInvitation,
  GitHubSnapshot,
} from "@/domains/website/contract/github-bridge";
import { getMaintainerManagementState } from "@/domains/website/contract/maintainer-operation";
import { jsonSchema } from "@/platform/json";
import type { Json } from "@/platform/json";

/* GitHub's side of who can change the website, with the key of the practice's own GitHub App. It
   runs where that key is: in the bridge (workers/github-bridge), or in a local server that was
   given a key of its own. */

const GITHUB_API = "https://api.github.com";
const GITHUB_API_VERSION = "2026-03-10";
const REPOSITORY = `/repos/${GITHUB_ACCOUNT}/${GITHUB_REPOSITORY_NAME}`;

/** GitHub refused with a status, or gave no answer that can be used. */
class GitHubApiError extends Error {
  readonly status: number | null;

  constructor(status: number | null) {
    super("GitHub API request failed");
    this.status = status;
  }
}

interface GitHubResponse {
  readonly status: number;
  readonly data: Json;
}

async function readGitHubResponse(response: Response): Promise<GitHubResponse> {
  const { ok, status } = response;
  if (!ok) throw new GitHubApiError(status);
  const body = status === 204 ? "" : await response.text();
  if (body === "") return { status, data: null };
  try {
    return { status, data: jsonSchema.parse(JSON.parse(body)) };
  } catch {
    throw new GitHubApiError(null);
  }
}

/* The part of each GitHub reply the portal relies on. Anything else GitHub sends is dropped. */

const positiveInteger = z.number().int().positive();

const accountSchema = z.object({ id: positiveInteger, login: z.string().min(1) });

const userSchema = accountSchema.extend({ type: z.literal("User") });

const installationSchema = z.object({
  account: z.object({
    id: z.literal(GITHUB_OWNER_ID),
    login: z.literal(GITHUB_ACCOUNT),
    type: z.literal("User"),
  }),
  target_type: z.literal("User"),
  repository_selection: z.enum(["all", "selected"]),
  suspended_at: z.null(),
  permissions: z.object({
    // A missing or unknown level counts as no access.
    administration: z.enum(["none", "read", "write"]).catch("none"),
  }),
});

const tokenSchema = z.object({ token: z.string().min(1) });

const repositorySchema = z.object({
  id: z.literal(GITHUB_REPOSITORY_ID),
  full_name: z.literal(`${GITHUB_ACCOUNT}/${GITHUB_REPOSITORY_NAME}`),
  owner: z.object({ id: z.literal(GITHUB_OWNER_ID), login: z.literal(GITHUB_ACCOUNT) }),
});

/** The owner may hold any role; everyone else must hold exactly `write`. */
const collaboratorsSchema = z.array(
  z.union([
    accountSchema.extend({ id: z.literal(GITHUB_OWNER_ID) }),
    accountSchema.extend({ role_name: z.literal("write") }),
  ]),
);

const invitationsSchema = z.array(z.object({ id: positiveInteger, invitee: accountSchema }));

function parseReply<Schema extends z.ZodType>(schema: Schema, data: Json): z.output<Schema> {
  const result = schema.safeParse(data);
  if (!result.success) throw new GitHubApiError(null);
  return result.data;
}

interface Configuration {
  readonly appId: string;
  readonly installationId: string;
  readonly privateKey: KeyObject;
}

function readGithubConfiguration(): Configuration | null {
  const appId = process.env.PORTAL_GITHUB_APP_ID?.trim() ?? "";
  const installationId = process.env.PORTAL_GITHUB_APP_INSTALLATION_ID?.trim() ?? "";
  const rawPrivateKey = process.env.PORTAL_GITHUB_APP_PRIVATE_KEY?.trim() ?? "";
  const values = [appId, installationId, rawPrivateKey];

  if (values.every((value) => value === "")) return null;
  if (values.some((value) => value === "")) {
    throw new Error("Incomplete GitHub App configuration");
  }
  if (!/^[1-9]\d*$/.test(appId) || !/^[1-9]\d*$/.test(installationId)) {
    throw new Error("Invalid GitHub App identifiers");
  }

  const pem = rawPrivateKey.includes("-----BEGIN")
    ? rawPrivateKey.replaceAll("\\n", "\n")
    : Buffer.from(rawPrivateKey, "base64").toString("utf8");
  const privateKey = createPrivateKey(pem.trim());
  if (privateKey.asymmetricKeyType !== "rsa") {
    throw new Error("Invalid GitHub App private key");
  }

  return { appId, installationId, privateKey };
}

function encodeJwtPart(value: Json): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function createAppJwt(appId: string, privateKey: KeyObject): string {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encodeJwtPart({ alg: "RS256", typ: "JWT" })}.${encodeJwtPart({
    iat: now - 60,
    exp: now + 9 * 60,
    iss: appId,
  })}`;
  const signature = signBytes("RSA-SHA256", Buffer.from(unsigned), privateKey).toString(
    "base64url",
  );
  return `${unsigned}.${signature}`;
}

async function githubRequest(
  path: string,
  token: string,
  options: Readonly<{
    method?: "GET" | "POST" | "PUT" | "DELETE";
    body?: string;
  }> = {},
): Promise<GitHubResponse> {
  let response: Response;
  try {
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "westchase-gi-portal",
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
    };
    const requestHeaders =
      options.body !== undefined && options.body !== ""
        ? { ...headers, "Content-Type": "application/json" }
        : headers;
    response = await fetch(`${GITHUB_API}${path}`, {
      method: options.method ?? "GET",
      headers: requestHeaders,
      body: options.body,
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new GitHubApiError(null);
  }
  return readGitHubResponse(response);
}

async function githubPages(path: string, token: string): Promise<Json[]> {
  const rows: Json[] = [];
  for (let page = 1; ; page += 1) {
    const separator = path.includes("?") ? "&" : "?";
    const { data } = await githubRequest(`${path}${separator}per_page=100&page=${page}`, token);
    const pageRows = parseReply(z.array(jsonSchema), data);
    rows.push(...pageRows);
    if (pageRows.length < 100) return rows;
  }
}

function parseMaintainers(rows: readonly Json[]): GitHubMaintainer[] {
  return parseReply(collaboratorsSchema, rows)
    .filter(({ id }) => id !== GITHUB_OWNER_ID)
    .map(({ id, login }) => ({ userId: id, login }));
}

function parseInvitations(rows: readonly Json[]): GitHubMaintainerInvitation[] {
  return parseReply(invitationsSchema, rows).map(({ id, invitee }) => ({
    invitationId: id,
    userId: invitee.id,
    login: invitee.login,
  }));
}

async function readSnapshot(
  token: string,
  management: GitHubSnapshot["management"],
  canReadInvitations: boolean,
): Promise<GitHubSnapshot> {
  const [collaborators, invitations] = await Promise.all([
    githubPages(`${REPOSITORY}/collaborators?affiliation=direct`, token),
    canReadInvitations ? githubPages(`${REPOSITORY}/invitations`, token) : null,
  ]);
  return {
    management,
    maintainers: parseMaintainers(collaborators),
    invitations: invitations === null ? null : parseInvitations(invitations),
  };
}

interface Connection {
  readonly token: string;
  readonly management: GitHubSnapshot["management"];
  readonly canReadInvitations: boolean;
}

async function openConnection(
  configuration: Configuration,
  mode: "read" | "write",
): Promise<Connection> {
  const appJwt = createAppJwt(configuration.appId, configuration.privateKey);
  const { administration } = parseReply(
    installationSchema,
    (await githubRequest(`/app/installations/${configuration.installationId}`, appJwt)).data,
  ).permissions;
  const management = getMaintainerManagementState(administration);
  if (mode === "write" && management !== "ready") {
    throw new GitHubApiError(403);
  }

  // ponytail: this staff-only workflow mints on demand; cache the one-hour
  // Token only if measured GitHub traffic makes the extra request material.
  const permissions =
    administration === "none"
      ? { metadata: "read" as const }
      : { metadata: "read" as const, administration: mode };
  const { token } = parseReply(
    tokenSchema,
    (
      await githubRequest(
        `/app/installations/${configuration.installationId}/access_tokens`,
        appJwt,
        {
          method: "POST",
          body: JSON.stringify({
            repository_ids: [GITHUB_REPOSITORY_ID],
            permissions,
          }),
        },
      )
    ).data,
  );
  // The token must open this repository and no namesake; any other identity is refused.
  parseReply(repositorySchema, (await githubRequest(REPOSITORY, token)).data);

  return {
    token,
    management,
    canReadInvitations: administration !== "none",
  };
}

const statusOf = (error: unknown) => (error instanceof GitHubApiError ? error.status : null);

const failed = (
  where: Extract<BridgeReply, { readonly ok: false }>["failed"],
  error?: unknown,
): BridgeReply => ({ ok: false, failed: where, status: statusOf(error) });

type Change = Extract<
  BridgeCommand,
  { readonly operation: "cancel_invitation" | "invite" | "revoke" }
>;

/** Asks GitHub for a change once, and says what it answered; null when it did not. */
async function askFor(change: Change, token: string): Promise<number | null> {
  const [method, path] =
    change.operation === "cancel_invitation"
      ? (["DELETE", `invitations/${change.invitationId}`] as const)
      : ([
          change.operation === "invite" ? "PUT" : "DELETE",
          `collaborators/${encodeURIComponent(change.login)}`,
        ] as const);
  try {
    return (await githubRequest(`${REPOSITORY}/${path}`, token, { method })).status;
  } catch (error) {
    return statusOf(error);
  }
}

async function accountOf(username: string, token: string): Promise<GitHubMaintainer> {
  const { data } = await githubRequest(`/users/${encodeURIComponent(username)}`, token);
  const { id, login } = parseReply(userSchema, data);
  return { userId: id, login };
}

/** Does one thing the portal asked for, and says what GitHub lists afterwards. */
export async function askGitHubDirectly(command: BridgeCommand): Promise<BridgeReply> {
  let configuration: Configuration | null;
  try {
    configuration = readGithubConfiguration();
  } catch (error) {
    return failed("connection", error);
  }
  if (configuration === null) return failed("configuration");

  const isRead = command.operation === "read";
  let connection: Connection;
  try {
    connection = await openConnection(configuration, isRead ? "read" : "write");
  } catch (error) {
    return failed("connection", error);
  }
  const { token, management, canReadInvitations } = connection;
  const snapshot = async () => readSnapshot(token, management, canReadInvitations);

  if (command.operation === "read" || command.operation === "prepare") {
    let listed: GitHubSnapshot;
    try {
      listed = await snapshot();
    } catch (error) {
      return failed("connection", error);
    }
    if (command.operation === "read" || command.username === null) {
      return { ok: true, snapshot: listed, target: null, status: null };
    }
    try {
      const target = await accountOf(command.username, token);
      return { ok: true, snapshot: listed, target, status: null };
    } catch (error) {
      return failed("username", error);
    }
  }

  const status = await askFor(command, token);
  // What GitHub says now decides how it ended, whether or not the change reported an error.
  const listed = await snapshot().catch(() => null);
  return { ok: true, snapshot: listed, target: null, status };
}
