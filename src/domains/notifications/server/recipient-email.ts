import "server-only";

import { RECIPIENT_CONFIRMATION_BODY } from "@/domains/notifications/contract";
import type { DeliveryOutcome, SendPortalEmail } from "@/platform/email/email";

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
