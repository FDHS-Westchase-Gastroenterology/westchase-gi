import "server-only";

import type { DeliveryOutcome, SendPortalEmail } from "@/platform/email/email";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";

/* The email that carries a setup link. It names nobody, because an address can be mistyped. */

const MESSAGE = {
  invite: {
    purpose: "staff_invite",
    subject: "Set up your Westchase GI portal access",
    before: [
      "You have been invited to the Westchase GI staff portal.",
      "Use this one-time link to choose your password:",
    ],
    after:
      "If the link has expired, ask a portal administrator for a new invitation. If you did not expect this invitation, contact the Westchase GI office directly.",
  },
  recovery: {
    purpose: "password_reset",
    subject: "Reset your Westchase GI portal password",
    before: [
      "Someone asked to reset your password for the Westchase GI staff portal.",
      "Use this one-time link to choose a new one:",
    ],
    after:
      "The link works for one hour. If you did not ask for this, you can ignore this email: your password stays as it is until the link is used. If it keeps happening, tell a portal administrator.",
  },
} as const satisfies Record<PasswordAuthFlow, object>;

/** Emails a setup link. `reference` stays the same for every try at one message. */
export async function sendSetupEmail(
  sendEmail: SendPortalEmail,
  message: Readonly<{ flow: PasswordAuthFlow; to: string; link: string; reference: string }>,
): Promise<DeliveryOutcome> {
  const { purpose, subject, before, after } = MESSAGE[message.flow];
  const outcome = await sendEmail({
    purpose,
    to: message.to,
    subject,
    text: [...before, message.link, after].join("\n\n"),
    idempotencyKey: `staff-setup/${message.reference}`,
  });
  return outcome.status;
}
