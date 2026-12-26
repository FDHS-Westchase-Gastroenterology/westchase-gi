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
  /** Installation still covers all repositories; owner must narrow it. */
  | "restrict_installation"
  /** Installation lacks administration write; owner must approve it. */
  | "permission_upgrade_required"
  | "ready";

export function getMaintainerManagementState(
  administration: InstallationAdministration,
): Exclude<MaintainerManagementState, "restrict_installation"> {
  return administration === "write" ? "ready" : "permission_upgrade_required";
}

interface MaintainerState {
  readonly maintainers: readonly { readonly userId: number }[];
  readonly invitations: readonly { readonly userId: number; readonly invitationId: number }[];
}

export function invitationIsActive(state: Readonly<MaintainerState>, userId: number): boolean {
  return (
    state.maintainers.some((maintainer) => maintainer.userId === userId) ||
    state.invitations.some((invitation) => invitation.userId === userId)
  );
}

export function invitationIsCancelled(
  state: Readonly<MaintainerState>,
  userId: number,
  invitationId: number,
): boolean {
  return (
    !state.invitations.some((invitation) => invitation.invitationId === invitationId) &&
    !state.maintainers.some((maintainer) => maintainer.userId === userId)
  );
}

export function maintainerIsRevoked(state: Readonly<MaintainerState>, userId: number): boolean {
  return !invitationIsActive(state, userId);
}
