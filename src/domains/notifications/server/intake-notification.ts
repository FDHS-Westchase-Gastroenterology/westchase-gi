import "server-only";

import { RECIPIENT_CONFIRMATION_BODY } from "@/domains/notifications/contract";
import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import type { DeliveryOutcome, PortalEmailOutcome, SendPortalEmail } from "@/platform/email/email";

type NotificationRecipient = Readonly<{
  id: string;
  email: string;
}>;

export interface NotificationEvent {
  readonly request_id: string;
  readonly type: "notification";
  readonly recipient: string;
  readonly provider_message_id: string | null;
  readonly status: DeliveryOutcome;
  readonly meta:
    | { readonly provider: string }
    | {
        readonly provider: string;
        readonly reason: Extract<PortalEmailOutcome, { status: "failed" }>["reason"];
        readonly provider_status_code: number | null;
      };
}

/** The new-request email. Settings › Notifications previews these and its test send uses them,
    so what staff see there is what a real request sends. */
export const NOTIFICATION_SUBJECT = "New appointment request — Westchase GI portal";

/** A test send says so in its subject, so nobody mistakes it for a patient's request. */
const TEST_NOTIFICATION_SUBJECT = `[Test] ${NOTIFICATION_SUBJECT}`;

const NOTIFICATION_INTRO = "A new appointment request is waiting in the Westchase GI portal.";

export function notificationText(portalUrl: string): string {
  return `${NOTIFICATION_INTRO}\n\nOpen the portal: ${portalUrl}`;
}

function eventFromOutcome(
  requestId: string,
  recipient: NotificationRecipient,
  outcome: Readonly<PortalEmailOutcome>,
): NotificationEvent {
  return {
    request_id: requestId,
    type: "notification",
    recipient: recipient.email,
    provider_message_id: outcome.status === "accepted" ? outcome.providerMessageId : null,
    status: outcome.status,
    meta:
      outcome.status === "accepted"
        ? { provider: outcome.provider }
        : {
            provider: outcome.provider,
            reason: outcome.reason,
            provider_status_code: outcome.providerStatusCode,
          },
  };
}

export async function createAppointmentNotificationEvents(
  sendEmail: SendPortalEmail,
  requestId: string,
  recipients: readonly NotificationRecipient[],
  portalUrl: string | null,
): Promise<NotificationEvent[]> {
  if (portalUrl === null || portalUrl === "") {
    return recipients.map((recipient) =>
      eventFromOutcome(requestId, recipient, {
        status: "failed",
        provider: "application",
        reason: "unconfigured",
        providerStatusCode: null,
      }),
    );
  }

  const text = notificationText(portalUrl);

  return Promise.all(
    recipients.map(async (recipient) =>
      eventFromOutcome(
        requestId,
        recipient,
        await sendEmail({
          purpose: "appointment_notification",
          to: recipient.email,
          subject: NOTIFICATION_SUBJECT,
          text,
          idempotencyKey: `appointment-notification/${requestId}/${recipient.id}`,
        }),
      ),
    ),
  );
}

/** The same message to every address that is on, marked as a test. It carries no request. */
export async function sendTestNotifications(
  sendEmail: SendPortalEmail,
  sendId: string,
  recipients: readonly NotificationRecipient[],
  portalUrl: string,
): Promise<PortalEmailOutcome[]> {
  const text = notificationText(portalUrl);
  return Promise.all(
    recipients.map(async (recipient) =>
      sendEmail({
        purpose: "appointment_notification_test",
        to: recipient.email,
        subject: TEST_NOTIFICATION_SUBJECT,
        text,
        idempotencyKey: `appointment-notification-test/${sendId}/${recipient.id}`,
      }),
    ),
  );
}

/** Confirms to a newly added address that it will receive new-request notices. */
export async function sendRecipientConfirmation(
  sendEmail: SendPortalEmail,
  recipient: Readonly<{ id: string; email: string }>,
): Promise<DeliveryOutcome> {
  const outcome = await sendEmail({
    purpose: "recipient_confirmation",
    to: recipient.email,
    subject: "Appointment notification access — Westchase GI portal",
    text: RECIPIENT_CONFIRMATION_BODY,
    idempotencyKey: `recipient-confirmation/${recipient.id}`,
  });
  return outcome.status;
}

/* A send settles within seconds of the request: the provider gets 8. A row still `pending`
   after this long lost its server before the send, or before the outcome was saved. */
const PENDING_GRACE_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

/** The PostgREST `or` filter for outbox rows whose email staff cannot count on. */
export function deliveryTroubleFilter(now: Date): string {
  const overdue = new Date(now.getTime() - PENDING_GRACE_MS).toISOString();
  return `status.in.(failed,retry_pending,exhausted),and(status.eq.pending,created_at.lt.${overdue})`;
}

/** How many new-request emails from the last day have not gone out, or null when unread. */
export async function countUndelivered(now: Date, db?: ServiceClient): Promise<number | null> {
  try {
    const { count, error } = await (db ?? serviceClient())
      .from("notification_outbox")
      .select("id", { count: "exact", head: true })
      .or(deliveryTroubleFilter(now))
      .gte("updated_at", new Date(now.getTime() - DAY_MS).toISOString());
    return error === null ? (count ?? 0) : null;
  } catch {
    return null;
  }
}
