/* The Activity log's contract (issue #357): the filters a page read takes, the rows it returns,
   and the address the filters live in. Browser-safe: the page, its controls and the server all
   read it. The read itself is `readActivity` in ../server/activity.ts, behind the readActivityPage action. */

import { z } from "zod";

import { timestampSchema } from "@/platform/contract";

/** What a row is about, as the log's chips name it. The server decides it and filters on it. */
export const ACTIVITY_CATEGORIES = [
  "appointments",
  "requests",
  "schedule",
  "sign_ins",
  "settings",
] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

export const ACTIVITY_CATEGORY_LABELS = {
  appointments: "Appointments",
  requests: "Requests",
  schedule: "Schedule and hours",
  sign_ins: "Sign-ins",
  settings: "Settings",
} as const satisfies Record<ActivityCategory, string>;

/** What happened to an appointment. An undo carries the action it undid, with `via: "undo"`. */
export const APPOINTMENT_ACTIONS = [
  "booked",
  "moved",
  "cancelled",
  "checked_in",
  "no_show",
  "completed",
] as const;
export type AppointmentAction = (typeof APPOINTMENT_ACTIONS)[number];

export const APPOINTMENT_ACTION_LABELS = {
  booked: "Booked",
  moved: "Moved",
  cancelled: "Cancelled",
  checked_in: "Checked in",
  no_show: "No-show",
  completed: "Completed",
} as const satisfies Record<AppointmentAction, string>;

export type ActivityIcon =
  | AppointmentAction
  | "activity"
  | "mail"
  | "phone"
  | "request"
  | "schedule"
  | "settings"
  | "staff"
  | "user";

export const ACTIVITY_PAGE_SIZE = 50;
export const ACTIVITY_QUERY_MAX = 200;

const categoryListSchema = z
  .array(z.enum(ACTIVITY_CATEGORIES))
  .max(ACTIVITY_CATEGORIES.length)
  .readonly();
const appointmentActionListSchema = z
  .array(z.enum(APPOINTMENT_ACTIONS))
  .max(APPOINTMENT_ACTIONS.length)
  .readonly();

/**
 * The log's filters. Every field is optional and an empty list means no filter. Dates are
 * inclusive practice-local days (America/New_York). `appointmentActions` narrows only the
 * Appointments category. `query` is matched as word prefixes against the actor, the patient,
 * the provider, the location, the appointment type and the action's words; it never goes in
 * an address, a log line or storage.
 */
export const activityFiltersSchema = z
  .strictObject({
    categories: categoryListSchema.optional(),
    appointmentActions: appointmentActionListSchema.optional(),
    providerId: z.uuid().optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    query: z.string().max(ACTIVITY_QUERY_MAX).optional(),
  })
  .refine((f) => f.from === undefined || f.to === undefined || f.from <= f.to, {
    path: ["to"],
  });
export type ActivityFilters = z.input<typeof activityFiltersSchema>;

/** Where the next page starts: after the last change this one read. Null for the first page. */
export const activityCursorSchema = z
  .strictObject({ occurredAt: timestampSchema, id: z.uuid() })
  .nullable();
export type ActivityCursor = z.output<typeof activityCursorSchema>;

/** One formatted row of the Activity log, ready to render without shipping raw audit blobs. */
export interface ActivityRow {
  readonly id: string;
  readonly occurredAt: string;
  readonly category: ActivityCategory;
  readonly actor: string;
  readonly via: "undo" | "system" | null;
  readonly icon: ActivityIcon;
  readonly sentence: string;
  /** Patient and provider names to emphasize in bold inside `sentence`. */
  readonly bold: readonly string[];
  readonly change: Readonly<{ before: string; after: string }> | null;
  readonly recordHref: string | null;
  readonly scheduleHref: string | null;
}

export type ActivityFailureCode = "unauthorized" | "invalid_command" | "unavailable";

export type ActivityPage =
  | {
      readonly ok: true;
      readonly rows: readonly ActivityRow[];
      readonly nextCursor: ActivityCursor;
      readonly counts: { readonly hidden: number } | null;
    }
  | { readonly ok: false; readonly code: ActivityFailureCode };

// ---- The address ----
//
// `/admin/audit?category=appointments&action=moved,cancelled&provider=<id>&from=YYYY-MM-DD&to=YYYY-MM-DD`.
// Lists are comma-separated. Search is never in the address.

export type ActivityUrlFilters = Readonly<Omit<ActivityFilters, "query">>;

type SearchParamValue = string | readonly string[] | undefined;

const firstParam = (value: SearchParamValue) =>
  typeof value === "string" ? value : (value?.[0] ?? "");

function listParam<T extends string>(value: SearchParamValue, allowed: readonly T[]): T[] {
  const words = new Set(firstParam(value).split(","));
  return allowed.filter((candidate) => words.has(candidate));
}

function dateParam(value: SearchParamValue): string | undefined {
  return z.iso.date().safeParse(firstParam(value)).data;
}

/**
 * Read the filters from the page's search params. A value the log does not know is dropped
 * rather than refused, so an old or edited link still opens the log; a reversed date range
 * keeps only its start.
 */
export function parseActivitySearchParams(
  params: Readonly<Record<string, SearchParamValue>>,
): ActivityUrlFilters {
  const categories = listParam(params.category, ACTIVITY_CATEGORIES);
  const actions = listParam(params.action, APPOINTMENT_ACTIONS);
  const providerId = z.uuid().safeParse(firstParam(params.provider)).data;
  const from = dateParam(params.from);
  const to = dateParam(params.to);
  return {
    categories: categories.length > 0 ? categories : undefined,
    appointmentActions: actions.length > 0 ? actions : undefined,
    providerId,
    from,
    to: to !== undefined && from !== undefined && to < from ? undefined : to,
  };
}

const MAX_TECHNICAL_PAGE = 10_000;

/** Bounded 1-based page number from `?page=`. */
export function parsePage(value: SearchParamValue): number {
  const parsed = Number(firstParam(value));
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, MAX_TECHNICAL_PAGE) : 1;
}

/** The address for a set of filters; with none it is `/admin/audit`. Search is never included. */
export function activityHref(filters: ActivityUrlFilters): string {
  const params = new URLSearchParams();
  const categories = ACTIVITY_CATEGORIES.filter((c) => filters.categories?.includes(c) === true);
  if (categories.length > 0) params.set("category", categories.join(","));
  const actions = APPOINTMENT_ACTIONS.filter(
    (a) => filters.appointmentActions?.includes(a) === true,
  );
  if (actions.length > 0) params.set("action", actions.join(","));
  if (filters.providerId !== undefined) params.set("provider", filters.providerId);
  if (filters.from !== undefined) params.set("from", filters.from);
  if (filters.to !== undefined) params.set("to", filters.to);
  const query = params.toString().replaceAll("%2C", ",");
  return `/admin/audit${query === "" ? "" : `?${query}`}`;
}

export const TECHNICAL_RECORD_SUMMARY_ID = "audit-page-summary";

export function technicalRecordHref(baseHref: string, page: number): string {
  const [path = "/admin/audit", query = ""] = baseHref.split("?");
  const params = new URLSearchParams(query);
  params.delete("page");
  if (page > 1) params.set("page", String(page));
  const search = params.toString().replaceAll("%2C", ",");
  return `${path}${search === "" ? "" : `?${search}`}#${TECHNICAL_RECORD_SUMMARY_ID}`;
}
