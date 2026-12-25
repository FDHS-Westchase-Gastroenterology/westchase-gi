import "server-only";

import { createPrivateKey, sign as signBytes } from "node:crypto";
import type { KeyObject } from "node:crypto";

import { z } from "zod";

import { getMaintainerManagementState } from "@/domains/website/contract/maintainer-operation";
import type { MaintainerManagementState } from "@/domains/website/contract/maintainer-operation";
import type {
  GitHubMaintainer,
  GitHubMaintainerInvitation,
} from "@/domains/website/contract/maintainer-view";
import { jsonSchema } from "@/platform/json";
import type { Json } from "@/platform/json";

const GITHUB_API = "https://api.github.com";
const GITHUB_API_VERSION = "2026-03-10";
const GITHUB_ACCOUNT = "FDHS-Westchase-Gastroenterology";
export const GITHUB_OWNER_ID = 305283597;
const GITHUB_REPOSITORY_NAME = "westchase-gi";
export const GITHUB_REPOSITORY_ID = 1289668601;
const CANONICAL_REPOSITORY = `${GITHUB_ACCOUNT}/${GITHUB_REPOSITORY_NAME}`;

export class GitHubApiError extends Error {
  readonly status: number | null;
  readonly kind: "provider" | "invalid_response";

  constructor(status: number | null, kind: "provider" | "invalid_response" = "provider") {
    super("GitHub API request failed");
    this.status = status;
    this.kind = kind;
  }
}

async function readGitHubResponse(response: Response): Promise<{ status: number; data: Json }> {
  if (!response.ok) throw new GitHubApiError(response.status);
  if (response.status === 204) return { status: response.status, data: null };
  const body = await response.text();
  if (!body) return { status: response.status, data: null };
  try {
    return { status: response.status, data: jsonSchema.parse(JSON.parse(body)) };
  } catch {
    throw new GitHubApiError(null, "invalid_response");
  }
}

interface GitHubMaintainerSnapshot {
  readonly ownerLogin: string;
  readonly management: MaintainerManagementState;
  readonly maintainers: readonly GitHubMaintainer[];
  readonly invitations: readonly GitHubMaintainerInvitation[] | null;
}

type GitHubMaintainerRead =
  | { state: "not_configured" | "unavailable" }
  | ({ state: "connected" } & GitHubMaintainerSnapshot);

export interface GitHubMaintainerSession {
  readonly initial: GitHubMaintainerSnapshot & {
    invitations: readonly GitHubMaintainerInvitation[];
  };
  resolveUser(username: string): Promise<GitHubMaintainer>;
  invite(username: string): Promise<number>;
  cancelInvitation(invitationId: number): Promise<number>;
  revoke(username: string): Promise<number>;
  refresh(): Promise<
    GitHubMaintainerSnapshot & { invitations: readonly GitHubMaintainerInvitation[] }
  >;
}

interface GitHubResponse {
  status: number;
  data: Json;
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
  full_name: z.literal(CANONICAL_REPOSITORY),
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
  if (!result.success) throw new GitHubApiError(null, "invalid_response");
  return result.data;
}

function readGithubConfiguration(): {
  appId: string;
  installationId: string;
  privateKey: KeyObject;
} | null {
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
  management: GitHubMaintainerSnapshot["management"],
  canReadInvitations: boolean,
): Promise<GitHubMaintainerSnapshot> {
  const [collaborators, invitations] = await Promise.all([
    githubPages(
      `/repos/${GITHUB_ACCOUNT}/${GITHUB_REPOSITORY_NAME}/collaborators?affiliation=direct`,
      token,
    ),
    canReadInvitations
      ? githubPages(`/repos/${GITHUB_ACCOUNT}/${GITHUB_REPOSITORY_NAME}/invitations`, token)
      : null,
  ]);
  return {
    ownerLogin: GITHUB_ACCOUNT,
    management,
    maintainers: parseMaintainers(collaborators),
    invitations: invitations === null ? null : parseInvitations(invitations),
  };
}

async function openConnection(mode: "read" | "write") {
  const configuration = readGithubConfiguration();
  if (!configuration) throw new GitHubApiError(null);

  const appJwt = createAppJwt(configuration.appId, configuration.privateKey);
  const { administration } = parseReply(
    installationSchema,
    (await githubRequest(`/app/installations/${configuration.installationId}`, appJwt)).data,
  ).permissions;
  const management: GitHubMaintainerSnapshot["management"] =
    getMaintainerManagementState(administration);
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
  parseReply(
    repositorySchema,
    (await githubRequest(`/repos/${GITHUB_ACCOUNT}/${GITHUB_REPOSITORY_NAME}`, token)).data,
  );

  return {
    token,
    management,
    canReadInvitations: administration !== "none",
  };
}

export function gitHubProviderStatus(error: Readonly<Error | undefined>): number | null {
  return error instanceof GitHubApiError ? error.status : null;
}

export async function getGitHubMaintainerRead(): Promise<GitHubMaintainerRead> {
  let configuration: ReturnType<typeof readGithubConfiguration>;
  try {
    configuration = readGithubConfiguration();
  } catch {
    return { state: "unavailable" };
  }
  if (!configuration) return { state: "not_configured" };

  try {
    const connection = await openConnection("read");
    return {
      state: "connected",
      ...(await readSnapshot(
        connection.token,
        connection.management,
        connection.canReadInvitations,
      )),
    };
  } catch {
    console.error("[portal-integrations] GitHub connection unavailable");
    return { state: "unavailable" };
  }
}

export async function openGitHubMaintainerSession(): Promise<GitHubMaintainerSession> {
  const connection = await openConnection("write");
  const refresh = async () => {
    const snapshot = await readSnapshot(connection.token, "ready", true);
    if (snapshot.invitations === null) {
      throw new GitHubApiError(null, "invalid_response");
    }
    return { ...snapshot, invitations: snapshot.invitations };
  };

  return {
    initial: await refresh(),
    async resolveUser(username) {
      const { data } = await githubRequest(
        `/users/${encodeURIComponent(username)}`,
        connection.token,
      );
      const { id, login } = parseReply(userSchema, data);
      return { userId: id, login };
    },
    async invite(username) {
      return (
        await githubRequest(
          `/repos/${GITHUB_ACCOUNT}/${GITHUB_REPOSITORY_NAME}/collaborators/${encodeURIComponent(username)}`,
          connection.token,
          { method: "PUT" },
        )
      ).status;
    },
    async cancelInvitation(invitationId) {
      return (
        await githubRequest(
          `/repos/${GITHUB_ACCOUNT}/${GITHUB_REPOSITORY_NAME}/invitations/${invitationId}`,
          connection.token,
          { method: "DELETE" },
        )
      ).status;
    },
    async revoke(username) {
      return (
        await githubRequest(
          `/repos/${GITHUB_ACCOUNT}/${GITHUB_REPOSITORY_NAME}/collaborators/${encodeURIComponent(username)}`,
          connection.token,
          { method: "DELETE" },
        )
      ).status;
    },
    refresh,
  };
}
