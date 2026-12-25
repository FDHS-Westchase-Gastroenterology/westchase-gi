import "server-only";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import type { AuditAction } from "@/domains/activity/contract/audit-actions";
import { beginExternalAudit, finishExternalAudit } from "@/domains/activity/server/audit";
import type { ExternalAudit } from "@/domains/activity/server/audit";
import {
  invitationIsActive,
  invitationIsCancelled,
  maintainerIsRevoked,
} from "@/domains/website/contract/maintainer-operation";
import type {
  MaintainerFailureCode,
  MaintainerMutationResult,
} from "@/domains/website/contract/maintainer-operation";
import type { MaintainerAccessModel } from "@/domains/website/contract/maintainer-view";
import type { Json } from "@/platform/json";
import { assertAdmin, requireRole } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";

import {
  GITHUB_OWNER_ID,
  GITHUB_REPOSITORY_ID,
  getGitHubMaintainerRead,
  gitHubProviderStatus,
  openGitHubMaintainerSession,
} from "./integrations";
import type { GitHubMaintainerSession } from "./integrations";

const usernameSchema = z.strictObject({
  username: z
    .string()
    .trim()
    .regex(/^(?!-)(?!.*--)[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/),
});
const invitationSchema = z.strictObject({
  invitationId: z.number().int().positive(),
});
const maintainerSchema = z.strictObject({
  userId: z.number().int().positive(),
});

function failure(code: MaintainerFailureCode): MaintainerMutationResult {
  return { ok: false, code };
}

function providerFailureCode(
  error: Readonly<Error | undefined>,
  operation: "invite" | "cancel_invitation" | "revoke",
): MaintainerFailureCode {
  const status = gitHubProviderStatus(error);
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (operation === "invite" && (status === 422 || status === 429)) {
    return "limit";
  }
  return "unavailable";
}

export async function getMaintainerAccessModel(): Promise<MaintainerAccessModel> {
  await requireRole("staff");
  const read = await getGitHubMaintainerRead();
  if (read.state !== "connected") return { state: read.state };

  return {
    state: "connected",
    ownerLogin: read.ownerLogin,
    management: read.management,
    maintainers: read.maintainers,
    invitations:
      read.invitations?.map(({ invitationId, login }) => ({
        invitationId,
        login,
      })) ?? null,
  };
}

async function openSession(): Promise<GitHubMaintainerSession | MaintainerMutationResult> {
  try {
    return await openGitHubMaintainerSession();
  } catch (error) {
    return failure(
      error instanceof Error && gitHubProviderStatus(error) === 403 ? "forbidden" : "unavailable",
    );
  }
}

function isFailure(
  value: Readonly<GitHubMaintainerSession | MaintainerMutationResult>,
): value is MaintainerMutationResult {
  return "ok" in value;
}

async function execute({
  actorEmail,
  action,
  operation,
  target,
  invitationId,
  session,
  perform,
  desired,
}: Readonly<{
  actorEmail: string;
  action: AuditAction;
  operation: "invite" | "cancel_invitation" | "revoke";
  target: { userId: number; login: string };
  invitationId?: number;
  session: GitHubMaintainerSession;
  perform(): Promise<number>;
  desired(snapshot: GitHubMaintainerSession["initial"]): boolean;
}>): Promise<MaintainerMutationResult> {
  const detail = {
    provider: "github",
    repository_id: GITHUB_REPOSITORY_ID,
    operation,
    target_login: target.login,
    target_id: target.userId,
  };
  const auditDetail =
    invitationId === undefined ? detail : { ...detail, invitation_id: invitationId };

  let audit: ExternalAudit;
  try {
    audit = await beginExternalAudit({
      actorEmail,
      action,
      entity: "repository_maintainers",
      entityId: null,
      detail: auditDetail,
    });
  } catch {
    return failure("unavailable");
  }

  let providerError: Error | undefined;
  let status: number | null;
  try {
    status = await perform();
  } catch (error) {
    providerError = error instanceof Error ? error : undefined;
    status = gitHubProviderStatus(providerError);
  }

  // What GitHub says now decides the outcome, whether or not the change reported an error.
  let snapshot: GitHubMaintainerSession["initial"] | undefined;
  let outcome: "succeeded" | "failed" | "unconfirmed";
  try {
    snapshot = await session.refresh();
    outcome = desired(snapshot) ? "succeeded" : "failed";
  } catch {
    outcome = "unconfirmed";
  }

  try {
    await finishExternalAudit(audit, outcome, status === null ? {} : { provider_status: status });
  } catch {
    outcome = "unconfirmed";
  }

  if (outcome === "succeeded") return { ok: true };
  if (outcome === "unconfirmed" || snapshot === undefined) return failure("unconfirmed");
  if (
    operation === "cancel_invitation" &&
    snapshot.maintainers.some(({ userId }) => userId === target.userId)
  ) {
    return failure("conflict");
  }
  if (
    operation === "revoke" &&
    snapshot.invitations.some(({ userId }) => userId === target.userId)
  ) {
    return failure("conflict");
  }
  return failure(providerFailureCode(providerError, operation));
}

export async function sendInvitation(actor: Actor, input: Json): Promise<MaintainerMutationResult> {
  assertAdmin(actor);
  const parsed = usernameSchema.safeParse(input);
  if (!parsed.success) return failure("invalid");

  const github = await openSession();
  if (isFailure(github)) return github;

  let target;
  try {
    target = await github.resolveUser(parsed.data.username);
  } catch (error) {
    return failure(providerFailureCode(error instanceof Error ? error : undefined, "invite"));
  }
  if (target.userId === GITHUB_OWNER_ID) return failure("conflict");
  if (
    github.initial.maintainers.some(({ userId }) => userId === target.userId) ||
    github.initial.invitations.some(({ userId }) => userId === target.userId)
  ) {
    return failure("conflict");
  }

  return execute({
    actorEmail: actor.email,
    action: AUDIT_ACTIONS.MAINTAINERS_INVITE,
    operation: "invite",
    target,
    session: github,
    perform: async () => github.invite(target.login),
    desired: (snapshot) => invitationIsActive(snapshot, target.userId),
  });
}

export async function cancelInvitation(
  actor: Actor,
  input: Json,
): Promise<MaintainerMutationResult> {
  assertAdmin(actor);
  const parsed = invitationSchema.safeParse(input);
  if (!parsed.success) return failure("invalid");

  const github = await openSession();
  if (isFailure(github)) return github;
  const invitation = github.initial.invitations.find(
    ({ invitationId }) => invitationId === parsed.data.invitationId,
  );
  if (!invitation) return failure("not_found");
  if (invitation.userId === GITHUB_OWNER_ID) return failure("invalid");

  return execute({
    actorEmail: actor.email,
    action: AUDIT_ACTIONS.MAINTAINERS_CANCEL,
    operation: "cancel_invitation",
    target: invitation,
    invitationId: invitation.invitationId,
    session: github,
    perform: async () => github.cancelInvitation(invitation.invitationId),
    desired: (snapshot) =>
      invitationIsCancelled(snapshot, invitation.userId, invitation.invitationId),
  });
}

export async function revokeAccess(actor: Actor, input: Json): Promise<MaintainerMutationResult> {
  assertAdmin(actor);
  const parsed = maintainerSchema.safeParse(input);
  if (!parsed.success || parsed.data.userId === GITHUB_OWNER_ID) {
    return failure("invalid");
  }

  const github = await openSession();
  if (isFailure(github)) return github;
  const target = github.initial.maintainers.find(({ userId }) => userId === parsed.data.userId);
  if (!target) return failure("not_found");

  return execute({
    actorEmail: actor.email,
    action: AUDIT_ACTIONS.MAINTAINERS_REVOKE,
    operation: "revoke",
    target,
    session: github,
    perform: async () => github.revoke(target.login),
    desired: (snapshot) => maintainerIsRevoked(snapshot, target.userId),
  });
}
