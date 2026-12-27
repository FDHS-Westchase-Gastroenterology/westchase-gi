import "server-only";

import { SendEmailCommand, SESClient, SESServiceException } from "@aws-sdk/client-ses";

import { localFixturesEnabled } from "@/platform/session/dev-sign-in";

import { createEmailSender } from "./email";
import type { PortalEmailTransport } from "./email";

/* Amazon SES. It has no idempotency key, so nothing here ever sends a message twice: the client
   does not retry, and a send without an answer is reported as one, never repeated. The caller's
   key travels as a message tag, where the provider's own event log can be matched to it. */

const LOCAL_SENDER = "Westchase GI <portal@mock.com>";

const setting = (name: string): string | undefined => {
  const value = process.env[name]?.trim();
  return value === "" ? undefined : value;
};

const sender = (): string => setting("SES_FROM") ?? LOCAL_SENDER;

/** What a recipient's mail app shows as the sender: the display name of `SES_FROM`, or its
    address when it has none. */
export function portalSenderName(): string {
  const from = sender();
  const named = /^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/.exec(from);
  return named?.[1] ?? from;
}

let client: SESClient | null = null;

const ses = (): SESClient =>
  (client ??= new SESClient({
    maxAttempts: 1,
    ...(setting("SES_ENDPOINT") === undefined ? {} : { endpoint: setting("SES_ENDPOINT") }),
  }));

/** A tag holds only letters, digits, `_`, `-`, `.` and `@`. */
const tagged = (value: string) => value.replaceAll(/[^\w.@-]/gu, "_").slice(0, 256);

const sesTransport: PortalEmailTransport = {
  provider: "ses",
  async send(message) {
    if (setting("SES_FROM") === undefined) {
      return { reason: "unconfigured", providerStatusCode: null };
    }
    try {
      const { MessageId: providerMessageId } = await ses().send(
        new SendEmailCommand({
          Source: sender(),
          Destination: { ToAddresses: [message.to] },
          Message: {
            Subject: { Data: message.subject, Charset: "UTF-8" },
            Body: { Text: { Data: message.text, Charset: "UTF-8" } },
          },
          Tags: [
            { Name: "purpose", Value: message.purpose },
            { Name: "key", Value: tagged(message.idempotencyKey) },
          ],
        }),
      );
      return providerMessageId === undefined || providerMessageId === ""
        ? { reason: "transport_failure", providerStatusCode: null }
        : { providerMessageId };
    } catch (error) {
      if (error instanceof Error && error.name === "CredentialsProviderError") {
        return { reason: "unconfigured", providerStatusCode: null };
      }
      if (!(error instanceof SESServiceException)) {
        return { reason: "transport_failure", providerStatusCode: null };
      }
      const providerStatusCode = error.$metadata.httpStatusCode ?? null;
      if (providerStatusCode === 429 || /thrott|toomanyrequests/iu.test(error.name)) {
        return { reason: "rate_limited", providerStatusCode };
      }
      // SES answers an address or a sender it will not take with a 4xx, and its own faults with a
      // 5xx, after which nobody can say whether the message went out.
      return {
        reason:
          providerStatusCode !== null && providerStatusCode < 500
            ? "rejected"
            : "transport_failure",
        providerStatusCode,
      };
    }
  },
};

/** Under local fixtures no email leaves this computer, and every send says it was accepted. */
const localTransport: PortalEmailTransport = {
  provider: "local",
  send: async (message) =>
    Promise.resolve({ providerMessageId: `local-${tagged(message.idempotencyKey)}` }),
};

const isLocalOnly = () => localFixturesEnabled() && setting("SES_ENDPOINT") === undefined;

export const sendPortalEmail = createEmailSender({
  provider: "ses",
  send: async (message) => (isLocalOnly() ? localTransport : sesTransport).send(message),
});
