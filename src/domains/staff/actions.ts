"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import { STAFF_TOURS } from "@/platform/session/tours";

import type { MutationResult, RoleResult, SetupLinkResult } from "./contract/accounts";
import { tourStartHref } from "./contract/tours";
import {
  changeRole,
  copySetupLink,
  deactivateAccount,
  inviteAccount,
  resendInvite,
  resetSignIn,
} from "./server/management";
import { setStaffTour } from "./server/own-account";

async function adminAction<Result extends MutationResult | RoleResult | SetupLinkResult>(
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

export async function inviteStaff(input: Json): Promise<MutationResult> {
  return adminAction(async (session) => inviteAccount(session, input));
}

export async function resendStaffInvite(input: Json): Promise<MutationResult> {
  return adminAction(async (session) => resendInvite(session, input));
}

export async function deactivateStaff(input: Json): Promise<MutationResult> {
  return adminAction(async (session) => deactivateAccount(session, input));
}

export async function changeStaffRole(input: Json): Promise<RoleResult> {
  return adminAction(async (session) => changeRole(session, input));
}

export async function resetStaffSignIn(input: Json): Promise<MutationResult> {
  return adminAction(async (session) => resetSignIn(session, input));
}

export async function copyStaffSetupLink(input: Json): Promise<SetupLinkResult> {
  return adminAction(async (session) => copySetupLink(session, input));
}

const tourSchema = z.enum(STAFF_TOURS);
const endTourSchema = z.object({
  tour: tourSchema,
  outcome: z.enum(["finished", "skipped"]),
});

/** Help's "Start the tour": records the tour as running and opens its first screen. */
export async function startTourAction(rawTour: Json): Promise<never> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const tour = tourSchema.parse(rawTour);
  const started = await setStaffTour(session, { tour, status: "pending" });
  if (started !== "done") throw new Error(`Tour start failed: ${started}`);
  revalidatePath("/admin", "layout");
  redirect(tourStartHref(tour));
}

/** Records a finished or skipped tour so it does not start again by itself. */
export async function endTourAction(
  input: Readonly<{ tour: Json; outcome: Json }>,
): Promise<{ ok: true } | { ok: false; code: "invalid" | "unavailable" }> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const parsed = endTourSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid" };
  const { tour, outcome: status } = parsed.data;
  if ((await setStaffTour(session, { tour, status })) !== "done") {
    return { ok: false, code: "unavailable" };
  }
  revalidatePath("/admin", "layout");
  return { ok: true };
}
