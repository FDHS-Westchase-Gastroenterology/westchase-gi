// Pinned mission contracts — the bridge between the intake pipeline, the
// Staff portal, and the E2E suite. Both the patient form and the server
// Route validate against THIS schema; the portal and audit trail consume
// THESE types and constants. Field names are the wire format (camelCase);
// The database layer maps time -> preferred_time and sourcePath ->
// Source_path at the insert boundary.

import { z } from "zod";

import { locales } from "@/lib/site";
import type { Locale } from "@/lib/site";

import { RELEASE_AUDIT_ACTIONS } from "./releases/release-state";

const mailboxSchema = z.email().max(254);

export function isMailbox(value: string): boolean {
  return mailboxSchema.safeParse(value).success;
}

export const REQUEST_FIELD_LIMITS = {
  name: 120,
  phone: 32,
  email: 254,
  message: 2000,
} as const;

export const REQUEST_LOCATIONS = ["any", "tampa", "lutz"] as const;
export type RequestLocation = (typeof REQUEST_LOCATIONS)[number];

export const REQUEST_TIMES = ["any", "morning", "afternoon"] as const;
export type RequestTime = (typeof REQUEST_TIMES)[number];

export const STAFF_ROLES = ["admin", "staff"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export function parseStaffRole(raw: string): StaffRole | null {
  return STAFF_ROLES.find((role) => role === raw) ?? null;
}

/** The first-sign-in tours (staff_tours.tour). Front desk accounts take only their own. */
export const STAFF_TOURS = ["front_desk", "admin"] as const;
export type StaffTour = (typeof STAFF_TOURS)[number];
export const STAFF_TOUR_STATUSES = ["pending", "finished", "skipped"] as const;
export type StaffTourStatus = (typeof STAFF_TOUR_STATUSES)[number];

/** The tour that starts on a role's first sign-in. */
export function roleTour(role: StaffRole): StaffTour {
  return role === "admin" ? "admin" : "front_desk";
}

/** The tours a role may take: an admin may take both. Mirrors portal_set_staff_tour. */
export function toursForRole(role: StaffRole): readonly StaffTour[] {
  return role === "admin" ? STAFF_TOURS : ["front_desk"];
}

export function parseStaffTour(raw: string): StaffTour | null {
  return STAFF_TOURS.find((tour) => tour === raw) ?? null;
}

/** The two one-time-link flows that may set a password (spec: staff onboarding and recovery). */
export const PASSWORD_AUTH_FLOWS = ["invite", "recovery"] as const;
export type PasswordAuthFlow = (typeof PASSWORD_AUTH_FLOWS)[number];

export function parsePasswordAuthFlow(raw: string): PasswordAuthFlow | null {
  return PASSWORD_AUTH_FLOWS.find((flow) => flow === raw) ?? null;
}

export const RESET_REQUEST_MESSAGE =
  "If an active staff account exists for that email, you’ll receive a password reset link.";

// This mirrors the intended hosted Auth setting and the committed local
// Configuration. Development and Production are still verified separately.
export const PASSWORD_RESET_RESEND_COOLDOWN_SECONDS = 60;

/**
 * Validation rules mirror the client rules the form applies: name required,
 * phone >= 10 digits once formatting is stripped, email optional but exactly
 * one practical mailbox when present (many patients 65+ have no email; phone
 * is the callback channel). Every free-text field has a shared
 * client/server/database cap. The honeypot field (HONEYPOT_FIELD) is
 * deliberately NOT part of this schema —
 * the route inspects and discards it before validation.
 */
export const requestInputSchema = z.object({
  name: z.string().trim().min(1, "name_required").max(REQUEST_FIELD_LIMITS.name, "name_too_long"),
  phone: z
    .string()
    .trim()
    .max(REQUEST_FIELD_LIMITS.phone, "phone_too_long")
    .refine((v) => v.replace(/\D/g, "").length >= 10, "phone_invalid"),
  email: z
    .string()
    .trim()
    .max(REQUEST_FIELD_LIMITS.email, "email_too_long")
    .refine((v) => v === "" || isMailbox(v), "email_invalid")
    .default(""),
  location: z.enum(REQUEST_LOCATIONS),
  time: z.enum(REQUEST_TIMES),
  message: z.string().trim().max(REQUEST_FIELD_LIMITS.message, "message_too_long").optional(),
  locale: z.enum(locales),
  sourcePath: z.string().trim().min(1).max(300).startsWith("/"),
});

export const staffRequestInputSchema = requestInputSchema.omit({
  locale: true,
  sourcePath: true,
});

/** The fields a patient or staff member fills in; also the query params a stale GET could carry. */
export const INTAKE_FIELDS = ["name", "phone", "email", "location", "time", "message"] as const;

export type IntakeField = (typeof INTAKE_FIELDS)[number];

export interface StaffRequestDraft {
  readonly name: string;
  readonly phone: string;
  readonly email: string;
  readonly location: string;
  readonly time: string;
  readonly message: string;
}

export type CreateStaffRequestActionState =
  | { status: "idle" }
  /**
   * The request exists and the caller stays where it was: the add dialog
   * remains open so staff return to the line they were working rather than
   * a new page.
   */
  | { status: "created"; requestId: string; name: string }
  | {
      status: "error";
      code: "validation" | "conflict" | "unavailable";
      /** Submitted values survive validation and ambiguous failures. */
      values: StaffRequestDraft;
      /** Reuse on every retry so an ambiguous response cannot duplicate work. */
      idempotencyKey: string | null;
      fieldErrors?: Partial<Record<IntakeField, string>>;
    };

export const INTAKE_FAILURE_CODES = ["validation", "rate_limited", "unavailable"] as const;
export type IntakeFailureCode = (typeof INTAKE_FAILURE_CODES)[number];

/** The only response shapes POST /api/requests may produce. */
export const intakeResponseSchema = z.union([
  z.object({ ok: z.literal(true), id: z.string() }),
  z.object({
    ok: z.literal(false),
    code: z.enum(INTAKE_FAILURE_CODES),
    fieldErrors: z.record(z.string(), z.string()).optional(),
  }),
]);

export type IntakeResponse = z.infer<typeof intakeResponseSchema>;

/** Flatten a zod failure into the IntakeResponse fieldErrors shape. */
export function zodFieldErrors(error: z.ZodError) {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : "_";
    if (!(key in fieldErrors)) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
}

/** Every staff-visible mutation writes one of these audit_log actions. */
export const AUDIT_ACTIONS = {
  AUTH_SIGN_IN: "auth.sign_in",
  RECIPIENTS_ADD: "recipients.add",
  RECIPIENTS_REMOVE: "recipients.remove",
  RECIPIENTS_TOGGLE: "recipients.toggle",
  RECIPIENTS_TEST_SEND: "recipients.test_send",
  STAFF_INVITE: "staff.invite",
  STAFF_ONBOARD: "staff.onboard",
  STAFF_PASSWORD_RESET: "staff.password_reset",
  STAFF_TOUR_DISMISS: "staff.tour_dismiss",
  STAFF_TOUR_RESTART: "staff.tour_restart",
  STAFF_TOUR_COMPLETE: "staff.tour_complete",
  STAFF_DEACTIVATE: "staff.deactivate",
  STAFF_ROLE: "staff.role",
  MAINTAINERS_INVITE: "maintainers.invite",
  MAINTAINERS_CANCEL: "maintainers.cancel",
  MAINTAINERS_REVOKE: "maintainers.revoke",
  /** How an outside change begun under another row ended; that row is never edited. */
  AUDIT_EXTERNAL_OUTCOME: "audit.external_outcome",
  REQUEST_CREATE: "request.create",
  REQUESTS_EXPORT: "requests.export",
  REQUESTS_PRINT_NEW: "requests.print_new",
  ...RELEASE_AUDIT_ACTIONS,
} as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

/** How often one admin may send the test new-request email from Settings › Notifications. */
export const NOTIFICATION_TEST_RATE_LIMIT = {
  limit: 3,
  windowSeconds: 10 * 60,
} as const;

/** JS-enabled submissions POST JSON here. */
export const INTAKE_API = "/api/requests";

/** Pre-hydration/no-JS submissions POST form data here (native form action). */
export const INTAKE_NOJS_ACTION = "/api/requests/form";

/** Server-rendered receipt page for the no-JS path. */
export function receiptPath(locale: Locale): string {
  return `/${locale}/appointment/received`;
}

/** Honeypot input name — filled means bot; drop silently, persist nothing. */
export const HONEYPOT_FIELD = "company";

/** Shared Postgres-backed intake rate limit. */
export const INTAKE_RATE_LIMIT = {
  limit: 5,
  windowSeconds: 10 * 60,
} as const;
