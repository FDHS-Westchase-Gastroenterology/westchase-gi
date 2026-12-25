"use server";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";

import {
  cancelMaintainerInviteMutation,
  inviteMaintainerMutation,
  revokeMaintainerMutation,
} from "./server/maintainers";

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
