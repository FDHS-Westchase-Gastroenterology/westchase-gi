import type { GitHubMaintainer, GitHubMaintainerInvitation } from "./github-bridge";
import type { MaintainerManagementState, MaintainerOperation } from "./maintainer-operation";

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
