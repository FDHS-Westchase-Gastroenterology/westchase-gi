import "server-only";

import { randomBytes } from "node:crypto";

import { after } from "next/server";
import { z } from "zod";

import { deliver, intendDelivery } from "@/domains/notifications/server/deliveries";
import { readPractice, recipientsOf } from "@/domains/notifications/server/practice-recipients";
import type { Locale } from "@/domains/practice/site";
import {
  HONEYPOT_FIELD,
  INTAKE_RATE_LIMIT,
  requestInputSchema,
  SUBMISSION_FIELD,
  zodFieldErrors,
} from "@/domains/requests/contract/intake";
import type { IntakeResponse } from "@/domains/requests/contract/intake";
import { sendPortalEmail } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import { asJsonObject, asJsonString } from "@/platform/json";
import type { Json } from "@/platform/json";
import { answerCommand } from "@/platform/medplum/command";
import { issue, redeem } from "@/platform/store/confirmations";
import { gatePublicRateLimit } from "@/platform/store/rate-limits";

import { addRequest } from "./request-intake";
import { verifySubmission } from "./submission";

interface IntakeResult {
  response: IntakeResponse;
  status: 200 | 201 | 400 | 409 | 429 | 503;
  receiptToken?: string;
}

/** How long a sent form's confirmation page can be opened, once. */
const CONFIRMATION = { purpose: "request-received", validSeconds: 15 * 60 } as const;

const INTAKE_SIGNING = { label: "intake-command" } as const;

const replySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), requestId: z.string() }),
  z.object({ ok: z.literal(false), code: z.enum(["conflict", "pending", "unavailable"]) }),
]);

function logOperationalFailure(
  event: string,
  context: Readonly<Record<string, number | string | null>> = {},
) {
  // Never pass request payloads or provider error messages here: they can
  // Contain patient fields. IDs, counts, status codes, and stable codes only.
  console.error(`[intake] ${event}`, context);
}

function honeypotIsFilled(value: Json | null): boolean {
  if (value === null) return false;
  const record = asJsonObject(value);
  if (record === null) return false;
  const honeypot = asJsonString(record[HONEYPOT_FIELD]);
  return honeypot !== null && honeypot.trim().length > 0;
}

/** The handle of the confirmation page. It names nothing, and works once. */
async function issueReceipt(locale: Locale): Promise<string | undefined> {
  try {
    return await issue(CONFIRMATION, locale);
  } catch {
    logOperationalFailure("receipt issue failed");
    return undefined;
  }
}

export async function consumeRequestReceipt(token: string, locale: Locale): Promise<boolean> {
  if (!/^[\w-]{43}$/u.test(token)) return false;
  try {
    return (await redeem(CONFIRMATION.purpose, token)) === locale;
  } catch {
    logOperationalFailure("receipt consume failed");
    return false;
  }
}

const refused = (
  code: Exclude<IntakeResponse, { ok: true }>["code"],
  status: IntakeResult["status"],
): IntakeResult => ({ response: { ok: false, code }, status });

/** Saves what a form sent, once for each form, with the messages staff will get about it. */
async function saveRequest(
  submission: string,
  input: z.output<typeof requestInputSchema>,
): Promise<z.output<typeof replySchema>> {
  return answerCommand(
    {
      identity: "intake-writer",
      reads: "intake-resolver",
      family: "intake",
      actor: { kind: "service", name: "website" },
      key: submission,
      intent: {
        signing: INTAKE_SIGNING,
        // The words are signed one by one, so none of them reaches the signed intent.
        fields: (sign) => ({
          command: {
            kind: "receive_request",
            name: sign(input.name),
            phone: sign(input.phone),
            email: sign(input.email),
            message: sign(input.message ?? ""),
            location: input.location,
            time: input.time,
            locale: input.locale,
            sourcePath: input.sourcePath,
          },
        }),
      },
      reply: replySchema,
      allow: (member) => member === null,
      refusals: {
        forbidden: { ok: false, code: "unavailable" },
        conflict: { ok: false, code: "conflict" },
      },
      decide: async ({ reader, tx, now }) => {
        const practice = await readPractice(reader);
        const recipients = recipientsOf(practice).filter((recipient) => recipient.active);
        const task = addRequest(tx, { ...input, takenBy: null }, now);
        for (const recipient of recipients) {
          intendDelivery(tx, {
            task,
            practiceId: practice.id,
            recipient,
            at: now.toISOString(),
          });
        }
        return {
          answer: { ok: true, requestId: task },
          audit: {
            action: "request.receive",
            effect: "C",
            about: [task],
            details: { origin: "website", notices: recipients.length },
          },
        };
      },
    },
    { pending: { ok: false, code: "pending" }, unavailable: { ok: false, code: "unavailable" } },
  );
}

/**
 * Stores a patient's request and answers. The staff emails go out through `defer`, which runs
 * them once the reply has been sent, so the patient never waits for the email provider. A
 * server killed in between leaves the deliveries waiting for the worker's next round, and Home
 * counts the late ones. `after` throws outside a request, so tests pass their own.
 */
export async function processIntake(
  rawInput: Json | null,
  headers: Headers,
  withReceipt = false,
  defer: (task: () => Promise<void>) => void = after,
): Promise<IntakeResult> {
  if (honeypotIsFilled(rawInput)) {
    return {
      response: { ok: true },
      status: 200,
      receiptToken: withReceipt ? randomBytes(32).toString("base64url") : undefined,
    };
  }

  const parsed = requestInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      response: {
        ok: false,
        code: "validation",
        fieldErrors: zodFieldErrors(parsed.error),
      },
      status: 400,
    };
  }

  const submission = verifySubmission(asJsonObject(rawInput)?.[SUBMISSION_FIELD]);
  if (!submission.ok) {
    if (submission.code === "unavailable") logOperationalFailure("submission key unavailable");
    return refused(submission.code, submission.code === "expired" ? 409 : 503);
  }

  const gated = await gatePublicRateLimit(INTAKE_RATE_LIMIT, headers, logOperationalFailure);
  if (!gated.ok) {
    return refused(gated.status === 429 ? "rate_limited" : "unavailable", gated.status);
  }

  const input = parsed.data;
  const saved = await saveRequest(submission.id, input);
  if (!saved.ok) {
    if (saved.code !== "conflict") {
      logOperationalFailure("request was not confirmed", { code: saved.code });
    }
    return refused(saved.code, saved.code === "conflict" ? 409 : 503);
  }

  const { requestId } = saved;
  const receiptToken = withReceipt ? await issueReceipt(input.locale) : undefined;

  // The durable request is authoritative; notification failures never
  // Downgrade the accepted response. The task catches its own errors because
  // Next logs whatever escapes it in full.
  try {
    defer(async () => {
      try {
        const link = portalUrl("/admin");
        if (link === null) logOperationalFailure("portal URL unavailable", { requestId });
        await deliver({ sendEmail: sendPortalEmail, portalUrl: link }, { requestId });
      } catch {
        logOperationalFailure("notification fan-out failed", { requestId });
      }
    });
  } catch {
    logOperationalFailure("notification scheduling failed", { requestId });
  }

  return { response: { ok: true }, status: 201, receiptToken };
}
