import "server-only";

import { RECIPIENT_CONFIRMATION_BODY } from "@/domains/notifications/contract";
import type { DeliveryOutcome, PortalEmailOutcome, SendPortalEmail } from "@/platform/email/email";

/* The words of every email about new requests. None of them says who asked, or for what: a
   message says that something waits, and the portal is where it is read. */

type NotificationRecipient = Readonly<{
  id: string;
  email: string;
}>;

/** The new-request email. Settings › Notifications previews these and its test send uses them,
    so what staff see there is what a real request sends. */
export const NOTIFICATION_SUBJECT = "New appointment request — Westchase GI portal";

/** A test send says so in its subject, so nobody mistakes it for a patient's request. */
const TEST_NOTIFICATION_SUBJECT = `[Test] ${NOTIFICATION_SUBJECT}`;

const NOTIFICATION_INTRO = "A new appointment request is waiting in the Westchase GI portal.";

export function notificationText(portalUrl: string): string {
  return `${NOTIFICATION_INTRO}\n\nOpen the portal: ${portalUrl}`;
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
