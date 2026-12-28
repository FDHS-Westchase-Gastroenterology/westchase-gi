import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import {
  bridgeReplySchema,
  GITHUB_ACCOUNT,
  GITHUB_OWNER_ID,
  GITHUB_REPOSITORY_ID,
  usernameSchema,
} from "@/domains/website/contract/github-bridge";
import type {
  BridgeCommand,
  BridgeReply,
  GitHubMaintainer,
  GitHubSnapshot,
} from "@/domains/website/contract/github-bridge";
import {
  invitationIsActive,
  invitationIsCancelled,
  maintainerIsRevoked,
} from "@/domains/website/contract/maintainer-operation";
import type {
  MaintainerAccessModel,
  MaintainerFailureCode,
  MaintainerMutationResult,
} from "@/domains/website/contract/maintainer-operation";
import { callFunction } from "@/platform/http/function-call";
import type { Json } from "@/platform/json";
import { answerCommand } from "@/platform/medplum/command";
import { intentOf } from "@/platform/medplum/command-signature";
import type { FhirReader } from "@/platform/medplum/search";
import { assertAdmin } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import { staffReader } from "@/platform/session/reader";

import { askGitHubDirectly } from "./github";
import {
  CHANGE_ACTIONS,
  fromChange,
  isLeftOpen,
  readOpenChanges,
  toChange,
} from "./maintainer-change";
import type { MaintainerChange, StoredChange } from "./maintainer-change";

/* Who can change the website, which GitHub decides. A change is written down before GitHub is
   asked, asked for once, and closed by what GitHub lists afterwards. */

const BRIDGE_DEADLINE_MS = 30_000;

/** GitHub's answer via bridge Lambda (or directly outside production), or null on timeout/error. */
export async function askGitHub(command: BridgeCommand): Promise<BridgeReply | null> {
  const bridge = process.env.WGI_GITHUB_BRIDGE_FUNCTION?.trim() ?? "";
  if (bridge === "") {
    return process.env.APP_ENV === "production"
      ? { ok: false, failed: "configuration", status: null }
      : askGitHubDirectly(command);
  }
  try {
    return bridgeReplySchema.parse(await callFunction(bridge, command, BRIDGE_DEADLINE_MS));
  } catch (error) {
    console.error("[website] the GitHub bridge did not answer", {
      kind: error instanceof Error ? error.name : "unknown",
    });
    return null;
  }
}

const inviteSchema = z.strictObject({ username: usernameSchema });
const invitationSchema = z.strictObject({ invitationId: z.number().int().positive() });
const maintainerSchema = z.strictObject({ userId: z.number().int().positive() });

const failure = (code: MaintainerFailureCode): MaintainerMutationResult => ({ ok: false, code });

type Snapshot = GitHubSnapshot & {
  readonly invitations: NonNullable<GitHubSnapshot["invitations"]>;
};
type Wanted = Pick<MaintainerChange, "invitationId" | "operation" | "target">;
type Outcome = "failed" | "succeeded" | "unconfirmed";

/** Whether GitHub lists what a change was meant to lead to. */
function isDone({ operation, target, invitationId }: Wanted, snapshot: Snapshot): boolean {
  switch (operation) {
    case "invite":
      return invitationIsActive(snapshot, target.userId);
    case "cancel_invitation":
      return invitationIsCancelled(snapshot, target.userId, invitationId ?? 0);
    case "revoke":
      return maintainerIsRevoked(snapshot, target.userId);
    default:
      return operation satisfies never;
  }
}

function complete(snapshot: GitHubSnapshot | null): Snapshot | null {
  const invitations = snapshot?.invitations ?? null;
  return snapshot === null || invitations === null ? null : { ...snapshot, invitations };
}

function codeFor(status: number | null, operation: Wanted["operation"]): MaintainerFailureCode {
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (operation === "invite" && (status === 422 || status === 429)) return "limit";
  return "unavailable";
}

/** One guarded command about these changes, given by an administrator. */
const givenBy = (actor: Pick<Actor, "id">, action: string, command: Record<string, Json>) =>
  ({
    identity: "settings",
    family: "maintainers",
    actor: { kind: "staff", id: actor.id },
    key: randomUUID(),
    intent: intentOf({ label: "maintainer-command" }, actor, command, action),
    allow: (member) => member?.role === "admin",
  }) satisfies Partial<Parameters<typeof answerCommand>[0]>;

const begunSchema = z.union([
  z.object({ id: z.string() }),
  z.object({ refused: z.enum(["unavailable", "unconfirmed"]) }),
]);
type Begun = z.output<typeof begunSchema>;
const UNAVAILABLE: Begun = { refused: "unavailable" };

const factsOf = ({ operation, target, invitationId }: Wanted) => ({
  provider: "github",
  repository_id: GITHUB_REPOSITORY_ID,
  operation,
  target_login: target.login,
  target_id: target.userId,
  ...(invitationId === null ? {} : { invitation_id: invitationId }),
});

/** Writes down that a change is about to be asked for. Nothing is asked for without that. */
const begin = async (actor: Pick<Actor, "id">, wanted: Wanted): Promise<Begun> =>
  answerCommand<Begun>(
    {
      ...givenBy(actor, CHANGE_ACTIONS[wanted.operation], factsOf(wanted)),
      reply: begunSchema,
      refusals: { forbidden: UNAVAILABLE, conflict: UNAVAILABLE },
      decide: async ({ reader, tx, now }) => {
        const open = await readOpenChanges(reader);
        // Two changes to one account at once could each be taken for the other's outcome.
        if (open.some(({ target }) => target.userId === wanted.target.userId)) {
          return { refuse: { refused: "unconfirmed" } };
        }
        const record = toChange({
          ...wanted,
          state: "pending",
          requestedBy: actor.id,
          requestedAt: now.toISOString(),
        });
        const reference = tx.create({ ...record, id: undefined });
        return {
          answer: { id: reference },
          audit: {
            action: CHANGE_ACTIONS[wanted.operation],
            effect: "E",
            about: [reference],
            details: factsOf(wanted),
          },
        };
      },
    },
    { pending: UNAVAILABLE, unavailable: UNAVAILABLE },
  );

/** Records how a change ended, beside the record of its beginning. False when that failed. */
const finish = async (
  actor: Pick<Actor, "id">,
  id: string,
  outcome: Outcome,
  status: number | null,
): Promise<boolean> =>
  answerCommand<boolean>(
    {
      ...givenBy(actor, AUDIT_ACTIONS.AUDIT_EXTERNAL_OUTCOME, { id, outcome }),
      reply: z.boolean(),
      refusals: { forbidden: false, conflict: false },
      decide: async ({ reader, tx }) => {
        const record = await reader.read("Basic", id);
        const change = record === null ? null : fromChange(record);
        if (change === null) return { refuse: false };
        // Somebody else has closed it since, or it is as open as it was.
        if (
          change.state !== "pending" &&
          (change.state !== "unconfirmed" || outcome === change.state)
        ) {
          return { refuse: true };
        }
        tx.update(change.record, toChange({ ...change, state: outcome }, change.record));
        return {
          answer: true,
          audit: {
            action: AUDIT_ACTIONS.AUDIT_EXTERNAL_OUTCOME,
            effect: "U",
            about: [`Basic/${id}`],
            details: { outcome, ...(status === null ? {} : { provider_status: status }) },
          },
        };
      },
    },
    { pending: false, unavailable: false },
  );

/** Closes changes that were left open, by what GitHub lists now. False when one could not be. */
async function closeLeftOpen(
  actor: Pick<Actor, "id">,
  open: readonly StoredChange[],
  snapshot: Snapshot,
): Promise<boolean> {
  let isClosed = true;
  for (const change of open.filter((one) => isLeftOpen(one, new Date()))) {
    // Each is a guarded write of its own, and those take turns anyway.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const isKept = await finish(
      actor,
      change.id,
      isDone(change, snapshot) ? "succeeded" : "failed",
      null,
    );
    isClosed &&= isKept;
  }
  return isClosed;
}

interface Prepared {
  readonly snapshot: Snapshot;
  readonly target: GitHubMaintainer | null;
}

/** What GitHub lists before a change, with whatever was left open closed by it. */
async function prepare(
  actor: Actor,
  username: string | null,
  reader: FhirReader | undefined,
): Promise<MaintainerFailureCode | Prepared> {
  const reply = await askGitHub({ operation: "prepare", username });
  if (reply === null) return "unavailable";
  if (!reply.ok) {
    return reply.failed === "username"
      ? codeFor(reply.status, "invite")
      : reply.status === 403
        ? "forbidden"
        : "unavailable";
  }
  const snapshot = complete(reply.snapshot);
  if (snapshot === null) return "unavailable";
  const open = await readOpenChanges(reader ?? (await staffReader()));
  await closeLeftOpen(actor, open, snapshot);
  return { snapshot, target: reply.target };
}

const commandFor = ({ operation, target, invitationId }: Wanted): BridgeCommand =>
  operation === "cancel_invitation"
    ? { operation, invitationId: invitationId ?? 0 }
    : { operation, login: target.login };

/* Refused before anything was asked for, or GitHub said no and still lists it as it was: that is a
   failure. A request GitHub gave no clear answer to may still be carried out a moment later. */
function outcomeOf(wanted: Wanted, reply: BridgeReply | null, snapshot: Snapshot | null): Outcome {
  if (snapshot !== null && isDone(wanted, snapshot)) return "succeeded";
  if (reply === null) return "unconfirmed";
  const isClear = snapshot !== null && reply.status !== null && reply.status < 500;
  return !reply.ok || isClear ? "failed" : "unconfirmed";
}

async function change(actor: Actor, wanted: Wanted): Promise<MaintainerMutationResult> {
  const begun = await begin(actor, wanted);
  if ("refused" in begun) return failure(begun.refused);

  const reply = await askGitHub(commandFor(wanted));
  const status = reply?.status ?? null;
  const snapshot = reply?.ok === true ? complete(reply.snapshot) : null;
  const outcome = outcomeOf(wanted, reply, snapshot);
  const isRecorded = await finish(actor, begun.id.replace("Basic/", ""), outcome, status);
  if (!isRecorded || outcome === "unconfirmed") return failure("unconfirmed");
  if (outcome === "succeeded") return { ok: true };

  const { operation, target } = wanted;
  const isAmong = (list: readonly { readonly userId: number }[] | undefined) =>
    list?.some(({ userId }) => userId === target.userId) === true;
  // The person accepted, or was invited again, while this was asked for.
  const isOvertaken =
    (operation === "cancel_invitation" && isAmong(snapshot?.maintainers)) ||
    (operation === "revoke" && isAmong(snapshot?.invitations));
  return failure(isOvertaken ? "conflict" : codeFor(status, operation));
}

async function runAdminChange<Parsed>(
  actor: Actor,
  input: Json,
  reader: FhirReader | undefined,
  schema: z.ZodType<Parsed>,
  usernameOf: (parsed: Parsed) => string | null,
  resolve: (parsed: Parsed, prepared: Prepared) => MaintainerFailureCode | Wanted,
): Promise<MaintainerMutationResult> {
  assertAdmin(actor);
  const parsed = schema.safeParse(input);
  if (!parsed.success) return failure("invalid");
  const prepared = await prepare(actor, usernameOf(parsed.data), reader);
  if (typeof prepared === "string") return failure(prepared);
  const wanted = resolve(parsed.data, prepared);
  return typeof wanted === "string" ? failure(wanted) : change(actor, wanted);
}

export const sendInvitation = async (
  actor: Actor,
  input: Json,
  reader?: FhirReader,
): Promise<MaintainerMutationResult> =>
  runAdminChange(
    actor,
    input,
    reader,
    inviteSchema,
    ({ username }) => username,
    (_parsed, { snapshot, target }) => {
      if (target === null) return "unavailable";
      if (target.userId === GITHUB_OWNER_ID || invitationIsActive(snapshot, target.userId)) {
        return "conflict";
      }
      return { operation: "invite", target, invitationId: null };
    },
  );

export const cancelInvitation = async (
  actor: Actor,
  input: Json,
  reader?: FhirReader,
): Promise<MaintainerMutationResult> =>
  runAdminChange(
    actor,
    input,
    reader,
    invitationSchema,
    () => null,
    ({ invitationId }, { snapshot }) => {
      const invitation = snapshot.invitations.find((one) => one.invitationId === invitationId);
      if (invitation === undefined) return "not_found";
      if (invitation.userId === GITHUB_OWNER_ID) return "invalid";
      return {
        operation: "cancel_invitation",
        target: { userId: invitation.userId, login: invitation.login },
        invitationId: invitation.invitationId,
      };
    },
  );

export const revokeAccess = async (
  actor: Actor,
  input: Json,
  reader?: FhirReader,
): Promise<MaintainerMutationResult> =>
  runAdminChange(
    actor,
    input,
    reader,
    maintainerSchema.refine(({ userId }) => userId !== GITHUB_OWNER_ID),
    () => null,
    ({ userId }, { snapshot }) => {
      const target = snapshot.maintainers.find((one) => one.userId === userId);
      return target === undefined
        ? "not_found"
        : { operation: "revoke", target, invitationId: null };
    },
  );

/** Closes every change that was left open, by asking GitHub what it lists now. */
export async function checkChanges(
  actor: Actor,
  reader?: FhirReader,
): Promise<MaintainerMutationResult> {
  assertAdmin(actor);
  const reply = await askGitHub({ operation: "prepare", username: null });
  const snapshot = reply?.ok === true ? complete(reply.snapshot) : null;
  if (snapshot === null) return failure(reply?.status === 403 ? "forbidden" : "unavailable");
  const open = await readOpenChanges(reader ?? (await staffReader()));
  return (await closeLeftOpen(actor, open, snapshot)) ? { ok: true } : failure("unavailable");
}

/** Who can change the website, and for an administrator what is still open about it. */
export async function getMaintainerAccessModel(
  actor: Pick<Actor, "role">,
  reader?: FhirReader,
): Promise<MaintainerAccessModel> {
  const [reply, open] = await Promise.all([
    askGitHub({ operation: "read" }),
    actor.role === "admin" ? readOpenChanges(reader ?? (await staffReader())) : [],
  ]);
  const unconfirmed = open
    .filter((one) => isLeftOpen(one, new Date()))
    .map(({ id, operation, target }) => ({ id, operation, login: target.login }));
  if (reply?.ok !== true || reply.snapshot === null) {
    const isMissing = reply?.ok === false && reply.failed === "configuration";
    return { state: isMissing ? "not_configured" : "unavailable", unconfirmed };
  }
  const { management, maintainers, invitations } = reply.snapshot;
  return {
    state: "connected",
    ownerLogin: GITHUB_ACCOUNT,
    management,
    maintainers,
    invitations: invitations?.map(({ invitationId, login }) => ({ invitationId, login })) ?? null,
    unconfirmed,
  };
}
