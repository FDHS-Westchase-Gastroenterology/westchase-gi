import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { onlyFictionalAws } from "./aws";

/* Amazon SES as the portal reaches it: its query API on a port of this computer. It keeps what it
   is given and sends nothing. `answers` decides how the next sends end. */

type Answer = "accepts" | "breaks" | "hangs up" | "rejects" | "throttles";

export interface SentMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly purpose: string;
  readonly key: string;
}

export interface MailSink {
  readonly messages: SentMessage[];
  /** How many sends were asked for, whatever became of them. */
  readonly tries: () => number;
  answers: (how: Answer) => void;
  readonly close: () => Promise<void>;
}

const NAMESPACE = 'xmlns="http://ses.amazonaws.com/doc/2010-12-01/"';

const ERRORS = {
  breaks: [500, "Receiver", "InternalFailure"],
  rejects: [400, "Sender", "MessageRejected"],
  throttles: [400, "Sender", "Throttling"],
} as const;

async function formOf(request: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of request) {
    if (chunk instanceof Uint8Array) chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

/** Listens, and points the portal's SES settings at itself until it is closed. */
export async function openMailSink(
  received: (message: SentMessage) => void = () => undefined,
): Promise<MailSink> {
  const messages: SentMessage[] = [];
  let tries = 0;
  let how: Answer = "accepts";

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const form = await formOf(request);
    tries += 1;
    if (how === "hangs up") {
      request.socket.destroy();
      return;
    }
    response.setHeader("content-type", "text/xml");
    if (how !== "accepts") {
      const [status, type, code] = ERRORS[how];
      response.statusCode = status;
      response.end(
        `<ErrorResponse ${NAMESPACE}><Error><Type>${type}</Type><Code>${code}</Code><Message>no</Message></Error></ErrorResponse>`,
      );
      return;
    }
    const message = {
      to: form.get("Destination.ToAddresses.member.1") ?? "",
      subject: form.get("Message.Subject.Data") ?? "",
      text: form.get("Message.Body.Text.Data") ?? "",
      purpose: form.get("Tags.member.1.Value") ?? "",
      key: form.get("Tags.member.2.Value") ?? "",
    };
    messages.push(message);
    received(message);
    response.end(
      `<SendEmailResponse ${NAMESPACE}><SendEmailResult><MessageId>message-${messages.length}</MessageId></SendEmailResult></SendEmailResponse>`,
    );
  }

  const server = createServer((request, response) => {
    void answer(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The mail sink has no port");
  onlyFictionalAws();
  process.env.SES_ENDPOINT = `http://127.0.0.1:${address.port}`;
  process.env.SES_FROM = "Westchase GI <portal@mock.com>";
  return {
    messages,
    tries: () => tries,
    answers(next) {
      how = next;
    },
    async close() {
      Reflect.deleteProperty(process.env, "SES_ENDPOINT");
      server.closeAllConnections();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    },
  };
}
