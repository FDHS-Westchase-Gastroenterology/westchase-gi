import "server-only";

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import { after } from "next/server";
import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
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
import type { IntakeResponse, staffRequestInputSchema } from "@/domains/requests/contract/intake";
import { sendPortalEmail } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import { asJsonObject, asJsonString } from "@/platform/json";
import type { Json } from "@/platform/json";
import { answerCommand } from "@/platform/medplum/command";
import { setting } from "@/platform/medplum/settings";
import type { Actor } from "@/platform/session/auth";
import { issue, redeem } from "@/platform/store/confirmations";
import { gatePublicRateLimit } from "@/platform/store/rate-limits";

import { addRequest } from "./request-intake";

/* Website and staff request intake, plus the signed form submission identity that prevents
   duplicate submissions on double-click or retry. */

const SUBMISSION_VERSION = "v1";
const SUBMISSION_VALID_MS = 24 * 60 * 60_000;
const SUBMISSION_FORMAT =
  /^v1\.([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(\d{13})\.([A-Za-z0-9_-]{43})$/u;

const submissionKeys = (): readonly string[] =>
  [
    setting("INTAKE_SUBMISSION_KEY"),
    ...(setting("INTAKE_SUBMISSION_RETIRED_KEYS") ?? "").split(","),
  ]
    .map((key) => key?.trim() ?? "")
    .filter((key) => key.length >= 32);

const sealSubmission = (key: string, body: string) =>
  createHmac("sha256", key).update("wgi:intake-submission:v1\0").update(body).digest();

/** A new identity for a form about to be shown, or null when no key is set. */
export function issueSubmission(now = Date.now()): string | null {
  const key = submissionKeys().at(0);
  if (key === undefined) return null;
  const body = `${SUBMISSION_VERSION}.${randomUUID()}.${now + SUBMISSION_VALID_MS}`;
  return `${body}.${sealSubmission(key, body).toString("base64url")}`;
}

type SubmissionCheck =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly code: "expired" | "unavailable" };

export function verifySubmission(token: unknown, now = Date.now()): SubmissionCheck {
  const accepted = submissionKeys();
  if (accepted.length === 0) return { ok: false, code: "unavailable" };
  const match = typeof token === "string" ? SUBMISSION_FORMAT.exec(token) : null;
  if (match === null) return { ok: false, code: "expired" };
  const [, id, expiry, signature] = match;
  const given = Buffer.from(signature, "base64url");
  const body = `${SUBMISSION_VERSION}.${id}.${expiry}`;
  const genuine = accepted.some((key) => {
    const expected = sealSubmission(key, body);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return genuine && Number(expiry) > now ? { ok: true, id } : { ok: false, code: "expired" };
}

interface IntakeResult {
  response: IntakeResponse;
  status: 200 | 201 | 400 | 409 | 429 | 503;
  receiptToken?: string;
}

/** How long a sent form's confirmation page can be opened, once. */
const CONFIRMATION = { purpose: "request-received", validSeconds: 15 * 60 } as const;

const INTAKE_SIGNING = { label: "intake-command" } as const;
const STAFF_REQUEST_SIGNING = { label: "staff-request-command" } as const;

const replySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), requestId: z.string() }),
  z.object({ ok: z.literal(false), code: z.enum(["conflict", "pending", "unavailable"]) }),
]);
type CommandReply = z.output<typeof replySchema>;

const INTAKE_REFUSALS = {
  forbidden: { ok: false, code: "unavailable" },
  conflict: { ok: false, code: "conflict" },
} as const;
const INTAKE_FALLBACKS = {
  pending: { ok: false, code: "pending" },
  unavailable: { ok: false, code: "unavailable" },
} as const;

function logOperationalFailure(
  event: string,
  context: Readonly<Record<string, number | string | null>> = {},
) {
  // Never pass request payloads or provider error messages here: they can
  // Contain patient fields. IDs, counts, status codes, and stable codes only.
  console.error(`[intake] ${event}`, context);
}

function honeypotIsFilled(value: Json | null): boolean {
  const record = value === null ? null : asJsonObject(value);
  const honeypot = record === null ? null : asJsonString(record[HONEYPOT_FIELD]);
  return honeypot !== null && honeypot.trim().length > 0;
}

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

const signedRequestFields = (
  sign: (value: string) => string,
  request: Pick<
    z.output<typeof requestInputSchema>,
    "email" | "location" | "message" | "name" | "phone" | "time"
  >,
) => ({
  name: sign(request.name),
  phone: sign(request.phone),
  email: sign(request.email),
  message: sign(request.message ?? ""),
  location: request.location,
  time: request.time,
});

/** Saves what a form sent, once for each form, with the messages staff will get about it. */
async function saveRequest(
  submission: string,
  input: z.output<typeof requestInputSchema>,
): Promise<CommandReply> {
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
            ...signedRequestFields(sign, input),
            locale: input.locale,
            sourcePath: input.sourcePath,
          },
        }),
      },
      reply: replySchema,
      allow: (member) => member === null,
      refusals: INTAKE_REFUSALS,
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
    INTAKE_FALLBACKS,
  );
}

/**
 * Adds a request staff took by phone or in person. The key makes a retry safe: the same key with
 * the same details answers with the first request, and with different ones is a `conflict`. Nobody
 * is emailed about it: whoever took it already knows.
 */
export async function createRequest(
  actor: Actor,
  {
    idempotencyKey,
    request,
  }: Readonly<{ idempotencyKey: string; request: z.output<typeof staffRequestInputSchema> }>,
): Promise<CommandReply> {
  return answerCommand(
    {
      identity: "requests",
      family: "staff-request",
      actor: { kind: "staff", id: actor.id },
      key: idempotencyKey,
      intent: {
        signing: STAFF_REQUEST_SIGNING,
        fields: (sign) => ({
          actorId: actor.id,
          command: { kind: "create_request", ...signedRequestFields(sign, request) },
        }),
      },
      reply: replySchema,
      allow: (member) => member !== null,
      refusals: INTAKE_REFUSALS,
      decide: async ({ tx, now }) => {
        const task = addRequest(
          tx,
          {
            ...request,
            locale: "en",
            sourcePath: "/admin/requests/new",
            takenBy: { id: actor.id },
          },
          now,
        );
        return Promise.resolve({
          answer: { ok: true as const, requestId: task },
          audit: {
            action: AUDIT_ACTIONS.REQUEST_CREATE,
            effect: "C" as const,
            about: [task],
            details: { origin: "staff" },
          },
        });
      },
    },
    INTAKE_FALLBACKS,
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
