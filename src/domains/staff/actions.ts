"use server";

import { revalidatePath } from "next/cache";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";

import type { MutationResult, RoleResult, SetupLinkResult } from "./contract/accounts";
import {
  changeRole,
  copySetupLink,
  deactivateAccount,
  inviteAccount,
  resendInvite,
  resetSignIn,
} from "./server/management";

/** Settings lists the accounts and the Activity log records what happened to them. */
function shown<Result extends MutationResult | RoleResult | SetupLinkResult>(
  result: Result,
): Result {
  if (result.ok) {
    revalidatePath("/admin/settings", "layout");
    revalidatePath("/admin/audit");
  }
  return result;
}

export async function inviteStaff(input: Json): Promise<MutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await inviteAccount(session, input));
}

export async function resendStaffInvite(input: Json): Promise<MutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await resendInvite(session, input));
}

export async function deactivateStaff(input: Json): Promise<MutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await deactivateAccount(session, input));
}

export async function changeStaffRole(input: Json): Promise<RoleResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await changeRole(session, input));
}

export async function resetStaffSignIn(input: Json): Promise<MutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await resetSignIn(session, input));
}

export async function copyStaffSetupLink(input: Json): Promise<SetupLinkResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await copySetupLink(session, input));
}
