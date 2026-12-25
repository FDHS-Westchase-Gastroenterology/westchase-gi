"use server";

import {
  addNotificationRecipientMutation,
  changeStaffRoleMutation,
  deactivateStaffMutation,
  inviteStaffMutation,
  removeNotificationRecipientMutation,
  resendStaffInviteMutation,
  sendTestNotificationMutation,
  toggleNotificationRecipientMutation,
  updateRecipientLabelMutation,
} from "@/lib/portal/administration/management";
import {
  cancelMaintainerInviteMutation,
  inviteMaintainerMutation,
  revokeMaintainerMutation,
} from "@/lib/portal/website/maintainers";
import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";

// Server actions are public POST endpoints: each one authenticates as its
// FIRST statement. The management mutations re-check the same role
// Internally (defense in depth for any other caller).

export async function addNotificationRecipient(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return addNotificationRecipientMutation(input);
}

export async function toggleNotificationRecipient(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return toggleNotificationRecipientMutation(input);
}

export async function updateRecipientLabel(input: Json) {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return updateRecipientLabelMutation(input, session.email);
}

export async function removeNotificationRecipient(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return removeNotificationRecipientMutation(input);
}

export async function sendTestNotification(input: Json = null) {
  await requireRole("admin", { unauthenticated: "throw" });
  return sendTestNotificationMutation(input);
}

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

export async function inviteMaintainer(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return inviteMaintainerMutation(input);
}

export async function cancelMaintainerInvite(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return cancelMaintainerInviteMutation(input);
}

export async function revokeMaintainer(input: Json) {
  await requireRole("admin", { unauthenticated: "throw" });
  return revokeMaintainerMutation(input);
}
