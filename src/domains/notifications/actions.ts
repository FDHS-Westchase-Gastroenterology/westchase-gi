"use server";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";

import {
  addNotificationRecipientMutation,
  removeNotificationRecipientMutation,
  sendTestNotificationMutation,
  toggleNotificationRecipientMutation,
  updateRecipientLabelMutation,
} from "./server/recipients";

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
