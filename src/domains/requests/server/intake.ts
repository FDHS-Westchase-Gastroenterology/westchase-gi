import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";

import { after } from "next/server";
import { z } from "zod";

import { createAppointmentNotificationEvents } from "@/domains/notifications/server/intake-notification";
import type { NotificationEvent } from "@/domains/notifications/server/intake-notification";
import type { Locale } from "@/domains/practice/site";
import {
  HONEYPOT_FIELD,
  INTAKE_RATE_LIMIT,
  requestInputSchema,
  zodFieldErrors,
} from "@/domains/requests/contract/intake";
import type { IntakeResponse } from "@/domains/requests/contract/intake";
import { attempt } from "@/platform/database/call";
import { claimRateLimit, rateLimitClient } from "@/platform/database/rate-limit";
import { retryingServiceClient, serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import { sendPortalEmail } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import { asJsonObject, asJsonString } from "@/platform/json";
import type { Json } from "@/platform/json";

interface IntakeResult {
  response: IntakeResponse;
  status: 200 | 201 | 400 | 429 | 503;
  receiptToken?: string;
}

const RECEIPT_TTL_MS = 15 * 60 * 1000;
const RECEIPT_TOKEN_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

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

function randomReceiptSecret(): string {
  return randomBytes(32).toString("base64url");
}

function receiptTokenHash(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function decoyReceiptToken(): string {
  return `${randomUUID()}.${randomReceiptSecret()}`;
}

async function issueRequestReceipt(
  client: ServiceClient,
  requestId: string,
  locale: Locale,
): Promise<string | undefined> {
  const secret = randomReceiptSecret();

  try {
    const result = await client
      .from("request_events")
      .insert({
        request_id: requestId,
        type: "receipt",
        status: "issued",
        meta: {
          locale,
          token_hash: receiptTokenHash(secret),
        },
      })
      .select("id")
      .single();
    const parsed = z.object({ id: z.string() }).safeParse(result.data);

    if (result.error !== null || !parsed.success) {
      logOperationalFailure("receipt issue failed", {
        requestId,
        code: result.error !== null ? result.error.code : "missing_row",
      });
      return undefined;
    }

    return `${parsed.data.id}.${secret}`;
  } catch {
    logOperationalFailure("receipt issue failed", {
      requestId,
      code: "request_failed",
    });
    return undefined;
  }
}

export async function consumeRequestReceipt(token: string, locale: Locale): Promise<boolean> {
  const match = RECEIPT_TOKEN_RE.exec(token);
  if (!match) return false;

  const [, eventId, secret] = match;
  let client: ServiceClient;
  try {
    client = serviceClient();
  } catch {
    logOperationalFailure("receipt consume unavailable");
    return false;
  }

  try {
    const { data, error } = await client
      .from("request_events")
      .update({ status: "consumed" })
      .eq("id", eventId)
      .eq("type", "receipt")
      .eq("status", "issued")
      .gt("created_at", new Date(Date.now() - RECEIPT_TTL_MS).toISOString())
      .contains("meta", {
        locale,
        token_hash: receiptTokenHash(secret),
      })
      .select("id")
      .maybeSingle();

    if (error !== null) {
      logOperationalFailure("receipt consume failed", {
        code: error.code,
      });
      return false;
    }

    return data !== null;
  } catch {
    logOperationalFailure("receipt consume failed", {
      code: "request_failed",
    });
    return false;
  }
}

async function recordNotificationEvents(
  client: ServiceClient,
  requestId: string,
  events: readonly NotificationEvent[],
) {
  if (events.length === 0) return;

  const { error } = await client.from("request_events").insert(events);
  if (error !== null) {
    logOperationalFailure("notification event write failed", {
      requestId,
      eventCount: events.length,
      code: error.code,
    });
  }
}

const recipientSchema = z.object({ id: z.string(), email: z.string() });
const outboxItemSchema = z.object({
  id: z.string(),
  notification_recipients: z.union([recipientSchema, z.array(recipientSchema)]).nullable(),
});

const OUTBOX_READ_DEADLINE_MS = 15_000;

async function notifyActiveRecipients(client: ServiceClient, requestId: string) {
  // The request is already saved and nothing else sends this email, so keep postgrest-js's
  // Longer retry schedule on a dedicated client with one outer deadline (no double-retry).
  const { data, error } = await retryingServiceClient()
    .from("notification_outbox")
    .select("id, delivery_key, recipient_id, notification_recipients(id,email)")
    .eq("request_id", requestId)
    .eq("status", "pending")
    .abortSignal(AbortSignal.timeout(OUTBOX_READ_DEADLINE_MS));

  if (error !== null) {
    logOperationalFailure("recipient lookup failed", {
      requestId,
      code: error.code,
    });
    return;
  }

  const items = z.array(outboxItemSchema).safeParse(data);
  if (!items.success || items.data.length === 0) return;

  const recipients = items.data.flatMap((item) => {
    const recipient = Array.isArray(item.notification_recipients)
      ? item.notification_recipients.at(0)
      : item.notification_recipients;
    return recipient === undefined || recipient === null ? [] : [recipient];
  });
  if (recipients.length === 0) return;

  const adminUrl = portalUrl("/admin");
  if (adminUrl === null || adminUrl === "") {
    logOperationalFailure("portal URL unavailable", { requestId });
  }

  const events = await createAppointmentNotificationEvents(
    sendPortalEmail,
    requestId,
    recipients,
    adminUrl,
  );

  await recordNotificationEvents(client, requestId, events);
  await Promise.all(
    items.data.map((item, index) => {
      const event = events.at(index);
      const accepted = event?.status === "accepted";
      const failedReason =
        event?.status === "failed" && "reason" in event.meta ? event.meta.reason : null;
      return client
        .from("notification_outbox")
        .update({
          status: accepted ? "delivered" : "failed",
          attempts: 1,
          normalized_outcome: accepted
            ? "accepted"
            : failedReason === "timed_out"
              ? "timeout"
              : (failedReason ?? "transport_failure"),
          delivered_at: accepted ? new Date().toISOString() : null,
        })
        .eq("id", item.id)
        .eq("status", "pending");
    }),
  );
}

/**
 * Stores a patient's request and answers. The staff emails go out through `defer`, which runs
 * them once the reply has been sent, so the patient never waits for the email provider. A
 * server killed in between leaves the outbox rows `pending`; Home counts those as delivery
 * trouble (`deliveryTroubleFilter`). `after` throws outside a request, so tests pass their own.
 */
export async function processIntake(
  rawInput: Json | null,
  headers: Headers,
  issueReceipt = false,
  defer: (task: () => Promise<void>) => void = after,
): Promise<IntakeResult> {
  if (honeypotIsFilled(rawInput)) {
    return {
      response: { ok: true, id: randomUUID() },
      status: 200,
      receiptToken: issueReceipt ? decoyReceiptToken() : undefined,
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

  let client: ServiceClient;
  try {
    client = serviceClient();
  } catch {
    logOperationalFailure("service client unavailable");
    return {
      response: { ok: false, code: "unavailable" },
      status: 503,
    };
  }

  const rateAllowed = await claimRateLimit(
    INTAKE_RATE_LIMIT,
    rateLimitClient(headers),
    client,
    (code) => {
      logOperationalFailure("rate-limit claim failed", { code });
    },
  );
  if (rateAllowed === null) {
    return {
      response: { ok: false, code: "unavailable" },
      status: 503,
    };
  }
  if (!rateAllowed) {
    return {
      response: { ok: false, code: "rate_limited" },
      status: 429,
    };
  }

  const input = parsed.data;
  const inserted = await attempt(
    "portal_create_request_with_outbox",
    {
      p_request: {
        name: input.name,
        phone: input.phone,
        email: input.email !== "" ? input.email : null,
        location: input.location,
        preferred_time: input.time,
        message: input.message !== undefined && input.message !== "" ? input.message : null,
        locale: input.locale,
        source_path: input.sourcePath,
      },
    },
    z.string(),
    client,
  );
  if (!inserted.ok) {
    logOperationalFailure("request insert failed", {
      code: inserted.sqlstate === "" ? "missing_row" : inserted.sqlstate,
    });
    return {
      response: { ok: false, code: "unavailable" },
      status: 503,
    };
  }

  const requestId = inserted.value;
  const receiptToken = issueReceipt
    ? await issueRequestReceipt(client, requestId, input.locale)
    : undefined;

  // The durable request is authoritative; notification failures never
  // Downgrade the accepted response. The task catches its own errors because
  // Next logs whatever escapes it in full.
  try {
    defer(async () => {
      try {
        await notifyActiveRecipients(client, requestId);
      } catch {
        logOperationalFailure("notification fan-out failed", { requestId });
      }
    });
  } catch {
    logOperationalFailure("notification scheduling failed", { requestId });
  }

  return {
    response: { ok: true, id: requestId },
    status: 201,
    receiptToken,
  };
}
