"use server";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";

import {
  changeStaffRoleMutation,
  deactivateStaffMutation,
  inviteStaffMutation,
  resendStaffInviteMutation,
} from "./server/management";

export async function inviteStaff(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return inviteStaffMutation(input);
}

export async function resendStaffInvite(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return resendStaffInviteMutation(input);
}

export async function deactivateStaff(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return deactivateStaffMutation(input);
}

export async function changeStaffRole(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return changeStaffRoleMutation(input);
}
