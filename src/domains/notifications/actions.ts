"use server";

import { revalidatePath } from "next/cache";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";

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

async function mutate<Result extends { readonly ok: boolean }>(
  run: (session: Actor) => Promise<Result>,
): Promise<Result> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  const result = await run(session);
  if (result.ok) {
    revalidatePath("/admin/settings", "layout");
    revalidatePath("/admin/audit");
  }
  return result;
}

export async function addNotificationRecipient(input: Json): Promise<AddRecipientResult> {
  return mutate(async (session) => addRecipient(session, input));
}

export async function toggleNotificationRecipient(input: Json): Promise<RecipientResult> {
  return mutate(async (session) => toggleRecipient(session, input));
}

export async function updateRecipientLabel(input: Json): Promise<UpdateRecipientLabelResult> {
  return mutate(async (session) => relabelRecipient(session, input));
}

export async function removeNotificationRecipient(input: Json): Promise<RecipientResult> {
  return mutate(async (session) => removeRecipient(session, input));
}

export async function sendTestNotification(input: Json = null): Promise<TestNotificationResult> {
  return sendTest(await requireRole("admin", { unauthenticated: "throw" }), input);
}
