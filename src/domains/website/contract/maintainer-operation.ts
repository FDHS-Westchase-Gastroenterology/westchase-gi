import type { GitHubMaintainer, GitHubMaintainerInvitation } from "./github-bridge";

/** What an administrator can have changed about who can change the website. */
export const MAINTAINER_OPERATIONS = ["invite", "cancel_invitation", "revoke"] as const;
export type MaintainerOperation = (typeof MAINTAINER_OPERATIONS)[number];

export type MaintainerFailureCode =
  | "invalid"
  | "not_found"
  | "conflict"
  | "forbidden"
  | "limit"
  | "unconfirmed"
  | "unavailable";

export type MaintainerMutationResult = { ok: true } | { ok: false; code: MaintainerFailureCode };

/** The administration permission the practice's GitHub installation grants the portal. */
type InstallationAdministration = "none" | "read" | "write";

/** How far that installation lets the portal manage maintainers. */
export type MaintainerManagementState =
  /** Installation lacks administration write; owner must approve it. */
  "permission_upgrade_required" | "ready";

export const getMaintainerManagementState = (
  administration: InstallationAdministration,
): MaintainerManagementState =>
  administration === "write" ? "ready" : "permission_upgrade_required";

interface MaintainerState {
  readonly maintainers: readonly { readonly userId: number }[];
  readonly invitations: readonly { readonly userId: number; readonly invitationId: number }[];
}

export const invitationIsActive = (state: Readonly<MaintainerState>, userId: number): boolean =>
  state.maintainers.some((maintainer) => maintainer.userId === userId) ||
  state.invitations.some((invitation) => invitation.userId === userId);

export const invitationIsCancelled = (
  state: Readonly<MaintainerState>,
  userId: number,
  invitationId: number,
): boolean =>
  !state.invitations.some((invitation) => invitation.invitationId === invitationId) &&
  !state.maintainers.some((maintainer) => maintainer.userId === userId);

export const maintainerIsRevoked = (state: Readonly<MaintainerState>, userId: number): boolean =>
  !invitationIsActive(state, userId);

/** An invitation not yet accepted; the GitHub identity a cancel submits. */
type PendingInvitation = Pick<GitHubMaintainerInvitation, "invitationId" | "login">;

/** A change that was asked for and never confirmed. Only an administrator is told. */
export interface UnconfirmedChange {
  readonly id: string;
  readonly operation: MaintainerOperation;
  readonly login: string;
}

/** The staff-facing read of who can change the website, as maintainers.ts composes it. */
export type MaintainerAccessModel = { readonly unconfirmed: readonly UnconfirmedChange[] } & (
  | { readonly state: "not_configured" }
  | { readonly state: "unavailable" }
  | {
      readonly state: "connected";
      readonly ownerLogin: string;
      readonly management: MaintainerManagementState;
      /** Null = this deployment cannot read the list yet (never stale data). */
      readonly maintainers: readonly GitHubMaintainer[] | null;
      readonly invitations: readonly PendingInvitation[] | null;
    }
);

export function getMaintainerViewState(
  model: MaintainerAccessModel,
  isAdmin: boolean,
  hasActions: boolean,
) {
  if (model.state !== "connected") {
    return {
      canManage: false,
      showSetup: false,
      showInvitationDisclosure: false,
      showEmptyState: false,
    };
  }
  return {
    canManage: isAdmin && hasActions && model.management === "ready",
    showSetup: isAdmin && model.management !== "ready",
    showInvitationDisclosure: model.maintainers !== null && model.invitations === null,
    showEmptyState: model.maintainers?.length === 0 && model.invitations?.length === 0,
  };
}
