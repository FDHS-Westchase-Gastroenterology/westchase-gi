"use server";

import { revalidatePath } from "next/cache";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";

import type {
  AddRecipientResult,
  RecipientResult,
  TestNotificationResult,
  UpdateRecipientLabelResult,
} from "./contract";
import {
  addRecipient,
  relabelRecipient,
  removeRecipient,
  sendTest,
  toggleRecipient,
} from "./server/recipients";

// Server actions are public POST endpoints: each one authenticates as its
// First statement. The recipient functions check the same role again, for
// Any other caller.

/** Settings lists the addresses and the Activity log records what happened to them. */
function shown<Result extends { readonly ok: boolean }>(result: Result): Result {
  if (result.ok) {
    revalidatePath("/admin/settings", "layout");
    revalidatePath("/admin/audit");
  }
  return result;
}

export async function addNotificationRecipient(input: Json): Promise<AddRecipientResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await addRecipient(session, input));
}

export async function toggleNotificationRecipient(input: Json): Promise<RecipientResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await toggleRecipient(session, input));
}

export async function updateRecipientLabel(input: Json): Promise<UpdateRecipientLabelResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await relabelRecipient(session, input));
}

export async function removeNotificationRecipient(input: Json): Promise<RecipientResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return shown(await removeRecipient(session, input));
}

export async function sendTestNotification(input: Json = null): Promise<TestNotificationResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  return sendTest(session, input);
}
