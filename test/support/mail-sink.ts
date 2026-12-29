import { listen } from "../../medplum/local/listen";
import { onlyFictionalAws } from "./aws";

/* Amazon SES as the portal reaches it: its query API on a port of this computer. It keeps what it
   is given and sends nothing. `answers` decides how the next sends end. */

type Answer = "accepts" | "breaks" | "hangs up" | "rejects" | "throttles";

interface SentMessage {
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

/** Listens, and points the portal's SES settings at itself until it is closed. */
export async function openMailSink(
  received: (message: SentMessage) => void = () => undefined,
): Promise<MailSink> {
  const messages: SentMessage[] = [];
  let tries = 0;
  let how: Answer = "accepts";
  const headers = { "content-type": "text/xml" };

  const { url, close } = await listen(0, async (request) => {
    const form = new URLSearchParams(await request.text());
    tries += 1;
    if (how === "hangs up") throw new Error("hang up");
    if (how !== "accepts") {
      const [status, type, code] = ERRORS[how];
      return new Response(
        `<ErrorResponse ${NAMESPACE}><Error><Type>${type}</Type><Code>${code}</Code><Message>no</Message></Error></ErrorResponse>`,
        { status, headers },
      );
    }
    const message: SentMessage = {
      to: form.get("Destination.ToAddresses.member.1") ?? "",
      subject: form.get("Message.Subject.Data") ?? "",
      text: form.get("Message.Body.Text.Data") ?? "",
      purpose: form.get("Tags.member.1.Value") ?? "",
      key: form.get("Tags.member.2.Value") ?? "",
    };
    messages.push(message);
    received(message);
    return new Response(
      `<SendEmailResponse ${NAMESPACE}><SendEmailResult><MessageId>message-${messages.length}</MessageId></SendEmailResult></SendEmailResponse>`,
      { headers },
    );
  });

  onlyFictionalAws();
  process.env.SES_ENDPOINT = url.slice(0, -1);
  process.env.SES_FROM = "Westchase GI <portal@mock.com>";
  return {
    messages,
    tries: () => tries,
    answers(next) {
      how = next;
    },
    async close() {
      Reflect.deleteProperty(process.env, "SES_ENDPOINT");
      await close();
    },
  };
}
