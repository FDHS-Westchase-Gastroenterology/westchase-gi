"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";
import { STAFF_TOURS } from "@/platform/session/tours";

import { tourStartHref } from "./contract/tours";
import { setStaffTour } from "./server/tours";

const tourSchema = z.enum(STAFF_TOURS);
const endTourSchema = z.object({
  tour: tourSchema,
  outcome: z.enum(["finished", "skipped"]),
});

/** What the tour runner sends when a tour ends: Done finishes it, Skip tour or Esc skips it. */
export interface EndTourInput {
  tour: Json;
  outcome: Json;
}

export type EndTourResult = { ok: true } | { ok: false; code: "invalid" | "unavailable" };

/** Help's "Start the tour": records the tour as running and opens its first screen. It answers by
    leaving the page, so a failure is thrown to the portal's error screen. */
export async function startTourAction(rawTour: Json): Promise<never> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const tour = tourSchema.parse(rawTour);
  const started = await setStaffTour(session, { tour, status: "pending" });
  if (!started.ok) throw new Error(`Tour start failed: ${started.sqlstate}`);
  revalidatePath("/admin", "layout");
  redirect(tourStartHref(tour));
}

/** Records a finished or skipped tour so it does not start again by itself. */
export async function endTourAction(input: Readonly<EndTourInput>): Promise<EndTourResult> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const parsed = endTourSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid" };
  const { tour, outcome: status } = parsed.data;
  const ended = await setStaffTour(session, { tour, status });
  if (!ended.ok) return { ok: false, code: "unavailable" };
  revalidatePath("/admin", "layout");
  return { ok: true };
}
