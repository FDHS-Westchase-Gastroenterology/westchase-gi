// The appointment request a patient sends. The patient form and the intake
// Route both validate against this schema. Field names are the wire format
// (camelCase); the server maps time -> preferred_time and sourcePath ->
// Source_path when it writes the row.

import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import { locales } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import { isMailbox } from "@/platform/text/mailbox";

export const REQUEST_FIELD_LIMITS = {
  name: 120,
  phone: 32,
  email: 254,
  message: 2000,
} as const;

export const REQUEST_TIMES = ["any", "morning", "afternoon"] as const;
export type RequestTime = (typeof REQUEST_TIMES)[number];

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

export type CreateStaffRequestResult =
  /**
   * The request exists and the caller stays where it was: the add dialog
   * remains open so staff return to the line they were working rather than
   * a new page.
   */
  | { ok: true; requestId: string; name: string }
  | {
      ok: false;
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
  domain: "wgi:intake-rate-limit:client:v1\0",
  limit: 5,
  windowSeconds: 10 * 60,
} as const;
