"use server";

import { revalidatePath } from "next/cache";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";

import type { InviteStaffResult, MutationResult } from "./contract/accounts";
import { changeRole, deactivateAccount, inviteAccount, resendInvite } from "./server/management";

/** Settings lists the accounts and the Activity log records what happened to them. */
function shown<Result extends InviteStaffResult | MutationResult>(result: Result): Result {
  if (result.ok) {
    revalidatePath("/admin/settings", "layout");
    revalidatePath("/admin/audit");
  }
  return result;
}

export async function inviteStaff(input: Json): Promise<InviteStaffResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await inviteAccount(session, input));
}

export async function resendStaffInvite(input: Json): Promise<InviteStaffResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await resendInvite(session, input));
}

export async function deactivateStaff(input: Json): Promise<MutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await deactivateAccount(session, input));
}

export async function changeStaffRole(input: Json): Promise<MutationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await changeRole(session, input));
}
