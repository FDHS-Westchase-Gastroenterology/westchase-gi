import { generateKeyPairSync } from "node:crypto";

import { GITHUB_ACCOUNT, GITHUB_OWNER_ID } from "@/domains/website/contract/github-bridge";
import type { Json } from "@/platform/json";

/* GitHub as the portal's bridge reaches it: the repository's maintainers and invitations, kept in
   this process. Only api.github.com is answered here; every other request goes on as before. */

const API = "https://api.github.com";
const REPOSITORY = `/repos/${GITHUB_ACCOUNT}/westchase-gi`;
const OWNER = { id: GITHUB_OWNER_ID, login: GITHUB_ACCOUNT };
export const INSTALLATION = {
  account: { ...OWNER, type: "User" },
  target_type: "User",
  repository_selection: "selected",
  suspended_at: null,
  permissions: { administration: "write" },
};
export const IDENTITY = {
  id: 1289668601,
  full_name: `${GITHUB_ACCOUNT}/westchase-gi`,
  owner: OWNER,
};
export const PATHS = {
  installation: "/app/installations/22",
  token: "/app/installations/22/access_tokens",
  repository: REPOSITORY,
  collaborators: `${REPOSITORY}/collaborators`,
  invitations: `${REPOSITORY}/invitations`,
} as const;

interface Account {
  readonly id: number;
  readonly login: string;
}

/** What becomes of a change: done and said so, done or not done without an answer, or refused. */
type Answer = "done" | "done, unanswered" | "lost" | number;

export interface FakeGitHub {
  readonly maintainers: Account[];
  readonly invitations: { readonly id: number; readonly invitee: Account }[];
  /** The changes GitHub was asked for, as `METHOD path`. */
  readonly changes: string[];
  /** Replies that take the place of the usual one, by path. */
  readonly replies: Map<string, Json>;
  answers: Answer;
  /** Whether it answers at all. */
  isUp: boolean;
  readonly close: () => void;
}

let privateKey: string | null = null;

function giveKey(): void {
  privateKey ??= generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  }).privateKey;
  process.env.PORTAL_GITHUB_APP_ID = "11";
  process.env.PORTAL_GITHUB_APP_INSTALLATION_ID = "22";
  process.env.PORTAL_GITHUB_APP_PRIVATE_KEY = privateKey;
}

const PEOPLE: readonly Account[] = [
  { id: 7, login: "ann" },
  { id: 8, login: "bob" },
  { id: 9, login: "cleo" },
  OWNER,
];
const named = (login: string) =>
  PEOPLE.find((one) => one.login.toLowerCase() === login.toLowerCase());

/** Stands in for GitHub until it is closed: ann maintains the website and bob is invited to. */
export function openGitHub(): FakeGitHub {
  giveKey();
  const onward = globalThis.fetch;

  function change(method: string, path: string): Response {
    github.changes.push(`${method} ${path.slice(REPOSITORY.length)}`);
    const { answers } = github;
    if (typeof answers === "number") return Response.json({}, { status: answers });
    if (answers !== "lost") {
      const last = decodeURIComponent(path.slice(path.lastIndexOf("/") + 1));
      const person = named(last);
      if (path.startsWith(PATHS.invitations)) {
        const at = github.invitations.findIndex(({ id }) => String(id) === last);
        github.invitations.splice(at, 1);
      } else if (person !== undefined && method === "PUT") {
        github.invitations.push({ id: person.id * 10, invitee: person });
      } else {
        const at = github.maintainers.findIndex(({ login }) => login === last);
        github.maintainers.splice(at, 1);
      }
    }
    if (answers !== "done") throw new TypeError("fetch failed");
    return new Response(null, { status: 204 });
  }

  function answer(method: string, path: string): Response {
    if (!github.isUp) throw new TypeError("fetch failed");
    const reply = github.replies.get(path);
    if (reply !== undefined) return Response.json(reply);
    if (path === PATHS.installation) return Response.json(INSTALLATION);
    if (path === PATHS.token) return Response.json({ token: "ghs_unit" });
    if (path === PATHS.repository) return Response.json(IDENTITY);
    if (method !== "GET") return change(method, path);
    if (path === PATHS.invitations) return Response.json(github.invitations);
    if (path === PATHS.collaborators) {
      const written = github.maintainers.map((one) => ({ ...one, role_name: "write" }));
      return Response.json([{ ...OWNER, role_name: "admin" }, ...written]);
    }
    const person = named(path.replace("/users/", ""));
    return person === undefined
      ? Response.json({}, { status: 404 })
      : Response.json({ ...person, type: "User" });
  }

  const github: FakeGitHub = {
    maintainers: [{ id: 7, login: "ann" }],
    invitations: [{ id: 80, invitee: { id: 8, login: "bob" } }],
    changes: [],
    replies: new Map(),
    answers: "done",
    isUp: true,
    close: () => {
      globalThis.fetch = onward;
    },
  };
  globalThis.fetch = async (input, init) => {
    const { url, method } = new Request(input, init);
    return url.startsWith(`${API}/`) ? answer(method, new URL(url).pathname) : onward(input, init);
  };
  return github;
}
