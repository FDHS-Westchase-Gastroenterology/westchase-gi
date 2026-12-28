"use server";

import { revalidatePath } from "next/cache";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";

import type { MaintainerMutationResult } from "./contract/maintainer-operation";
import { cancelInvitation, checkChanges, revokeAccess, sendInvitation } from "./server/maintainers";

/** GitHub may have changed even when the portal could not confirm it, and the Activity log has a
    row either way, so both screens read again whatever the answer was. */
function shown(result: MaintainerMutationResult): MaintainerMutationResult {
  revalidatePath("/admin/settings/software");
  revalidatePath("/admin/audit");
  return result;
}

export async function inviteMaintainer(input: Json): Promise<MaintainerMutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await sendInvitation(session, input));
}

export async function cancelMaintainerInvite(input: Json): Promise<MaintainerMutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await cancelInvitation(session, input));
}

export async function revokeMaintainer(input: Json): Promise<MaintainerMutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await revokeAccess(session, input));
}

/** Closes the changes nobody knows the end of, by what GitHub lists now. */
export async function checkMaintainerChanges(): Promise<MaintainerMutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await checkChanges(session));
}
