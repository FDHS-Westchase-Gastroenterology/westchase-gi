import type { DeliveryOutcome } from "@/platform/email/email";

/** How often one admin may send the test new-request email from Settings › Notifications. */
export const NOTIFICATION_TEST_RATE_LIMIT = {
  domain: "wgi:notification-test-rate-limit:actor:v1\0",
  limit: 3,
  windowSeconds: 10 * 60,
} as const;

export const RECIPIENTS_INTRO =
  "These addresses get an email when a patient sends a request from the website. Every request is on Home whether or not the email arrives.";

export const RECIPIENT_CONFIRMATION_BODY = [
  "A Westchase GI portal administrator added this address to appointment request notifications.",
  "Future notices are a heads-up. They say an appointment request is waiting and link to the secure portal. The portal is the record.",
  "If you did not expect this, contact the Westchase GI office directly.",
].join("\n\n");

export type UpdateRecipientLabelResult =
  | { ok: true }
  | { ok: false; code: "invalid" | "not_found" | "pending" | "unavailable" };

export interface RecipientFailure {
  ok: false;
  code: RecipientFailureCode;
  error: string;
}

export type RecipientFailureCode =
  | "invalid"
  | "not_found"
  | "conflict"
  | "none_on"
  | "limit"
  /** It may have been saved. The list says so once it can be read again. */
  | "pending"
  | "unavailable";

export type RecipientResult = { ok: true } | RecipientFailure;

export type TestNotificationResult =
  | { ok: true; recipientCount: number; accepted: number }
  | RecipientFailure;

export type AddRecipientResult = { ok: true; delivery: DeliveryOutcome } | RecipientFailure;

/** An address Settings › Notifications lists. */
export interface Recipient {
  readonly id: string;
  readonly email: string;
  readonly label: string | null;
  readonly active: boolean;
}
