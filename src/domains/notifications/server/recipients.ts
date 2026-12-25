import "server-only";

import { createHmac, randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { recordAudit } from "@/domains/activity/server/audit";
import { NOTIFICATION_TEST_RATE_LIMIT } from "@/domains/notifications/contract";
import type {
  AddRecipientResult,
  RecipientFailure,
  RecipientFailureCode,
  RecipientResult,
  TestNotificationResult,
  UpdateRecipientLabelResult,
  Recipient,
} from "@/domains/notifications/contract";
import { serviceClient, serviceRoleKey } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import { sendPortalEmail } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import type { Json } from "@/platform/json";
import { requireRole } from "@/platform/session/auth";
import { ADDRESS_PATTERN } from "@/platform/text/mailbox";

import { sendTestNotifications } from "./intake-notification";
import {
  addRecipientWithCompatibility,
  removeRecipientWithCompatibility,
  toggleRecipientWithCompatibility,
} from "./recipient-compatibility";
import { sendRecipientConfirmation } from "./recipient-email";
import { recipientRpcFailureCode, runRecipientMutationTransport } from "./recipient-rpc";

// Its own domain, so a test-send bucket never shares a key with intake or telemetry.
const TEST_SEND_HASH_DOMAIN = "wgi:notification-test-rate-limit:actor:v1\0";

const addRecipientSchema = z.strictObject({
  email: z.string().trim().min(1).max(254).regex(ADDRESS_PATTERN),
  label: z.string().trim().max(120).optional(),
  active: z.boolean().optional(),
});

const recipientStateSchema = z.strictObject({
  recipientId: z.uuid(),
  active: z.boolean(),
});

const updateRecipientLabelSchema = z.strictObject({
  recipientId: z.uuid(),
  label: z.string().nullable(),
});

const recipientIdInputSchema = z.strictObject({
  id: z.uuid(),
});

const recipientRowSchema = z.object({
  id: z.string(),
  email: z.string(),
  label: z.string().nullable(),
  active: z.boolean(),
}) satisfies z.ZodType<Recipient>;

/** Every address on the list, on or paused, oldest first. Throws when it cannot be read. */
export async function readRecipients(db: ServiceClient = serviceClient()): Promise<Recipient[]> {
  const { data, error } = await db
    .from("notification_recipients")
    .select("id, email, label, active")
    .order("created_at", { ascending: true });
  if (error !== null) {
    throw new Error(`Recipient read failed: ${error.code}`);
  }
  const rows = z.array(recipientRowSchema).safeParse(data);
  if (!rows.success) {
    throw new Error("Recipient read failed: invalid");
  }
  return rows.data;
}

function recipientFailure(code: RecipientFailureCode, error: string): RecipientFailure {
  return { ok: false, code, error };
}

function recipientsChanged(): void {
  revalidatePath("/admin/settings", "layout");
  revalidatePath("/admin/audit");
}

export async function addNotificationRecipientMutation(input: Json): Promise<AddRecipientResult> {
  const session = await requireRole("admin");
  const parsed = addRecipientSchema.safeParse(input);
  if (!parsed.success) {
    return recipientFailure(
      "invalid",
      "Enter a complete email address. A label can be up to 120 characters.",
    );
  }

  const db = serviceClient();
  const email = parsed.data.email.toLowerCase();
  const active = parsed.data.active ?? true;
  const label =
    parsed.data.label === undefined || parsed.data.label === "" ? null : parsed.data.label;
  const mutation = await runRecipientMutationTransport(
    () =>
      db
        .rpc("portal_add_notification_recipient", {
          p_actor_email: session.email,
          p_email: email,
          p_label: label,
          p_active: active,
        })
        .overrideTypes<string, { merge: false }>(),
    async () =>
      addRecipientWithCompatibility(db, {
        actorEmail: session.email,
        email,
        label,
        active,
      }),
  );
  let recipientId: string;
  if (mutation.transport === "compatibility") {
    if (!mutation.response.ok) {
      if (mutation.response.code === "conflict") {
        return recipientFailure("conflict", "That address is already on the list.");
      }
      return recipientFailure("unavailable", "That address couldn't be added. Try again.");
    }
    recipientId = mutation.response.recipientId;
  } else {
    const rpc = mutation.response;
    const parsedId = z.string().safeParse(rpc.data);
    if (rpc.error !== null || !parsedId.success) {
      if (
        recipientRpcFailureCode("add", rpc.error !== null ? rpc.error.code : undefined) ===
        "conflict"
      ) {
        return recipientFailure("conflict", "That address is already on the list.");
      }
      return recipientFailure("unavailable", "That address couldn't be added. Try again.");
    }
    recipientId = parsedId.data;
  }

  recipientsChanged();
  const delivery = await sendRecipientConfirmation(sendPortalEmail, {
    id: recipientId,
    email,
  });

  return { ok: true, delivery };
}

/**
 * An admin may correct a recipient label without remove-and-re-add
 * (which would re-send the confirmation email). The RPC owns the durable
 * write and its own `recipients.label_update` audit row.
 */
export async function updateRecipientLabelMutation(
  input: Json,
  actorEmail: string,
): Promise<UpdateRecipientLabelResult> {
  const parsed = updateRecipientLabelSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid" };
  }

  const trimmed = parsed.data.label === null ? null : parsed.data.label.trim();
  const label = trimmed === null || trimmed === "" ? null : trimmed;
  if (label !== null && (label.length < 1 || label.length > 120)) {
    return { ok: false, code: "invalid" };
  }

  const { error } = await serviceClient()
    .rpc("portal_update_recipient_label", {
      p_actor_email: actorEmail,
      p_recipient_id: parsed.data.recipientId,
      p_label: label,
    })
    .overrideTypes<boolean, { merge: false }>();

  if (error) {
    if (error.code === "P0002" || error.code === "22P02") {
      return { ok: false, code: "not_found" };
    }
    if (error.code === "22023") {
      return { ok: false, code: "invalid" };
    }
    return { ok: false, code: "unavailable" };
  }

  // No-op (same label) returns false from the RPC; treat as success.
  recipientsChanged();
  return { ok: true };
}

/** Pausing and resuming an address is a settings change: admin-only, like every other. */
export async function toggleNotificationRecipientMutation(input: Json): Promise<RecipientResult> {
  const session = await requireRole("admin");
  const parsed = recipientStateSchema.safeParse(input);
  if (!parsed.success) {
    return recipientFailure("invalid", "That address isn't on the list anymore.");
  }

  const db = serviceClient();
  const mutation = await runRecipientMutationTransport(
    () =>
      db
        .rpc("portal_toggle_notification_recipient", {
          p_actor_email: session.email,
          p_recipient_id: parsed.data.recipientId,
          p_active: parsed.data.active,
        })
        .overrideTypes<boolean, { merge: false }>(),
    async () =>
      toggleRecipientWithCompatibility(db, {
        actorEmail: session.email,
        recipientId: parsed.data.recipientId,
        active: parsed.data.active,
      }),
  );

  if (mutation.transport === "compatibility") {
    if (!mutation.response.ok) {
      if (mutation.response.code === "not_found") {
        return recipientFailure("not_found", "That address isn't on the list anymore.");
      }
      return recipientFailure("unavailable", "That change didn't save. Try again.");
    }
  } else if (mutation.response.error !== null) {
    if (recipientRpcFailureCode("toggle", mutation.response.error.code) === "not_found") {
      return recipientFailure("not_found", "That address isn't on the list anymore.");
    }
    return recipientFailure("unavailable", "That change didn't save. Try again.");
  }

  recipientsChanged();
  return { ok: true };
}

async function testSendAllowed(db: ServiceClient, userId: string): Promise<boolean | null> {
  const result = await db.rpc("portal_check_intake_rate_limit", {
    p_client_hash: createHmac("sha256", serviceRoleKey())
      .update(TEST_SEND_HASH_DOMAIN)
      .update(userId)
      .digest("hex"),
    p_limit: NOTIFICATION_TEST_RATE_LIMIT.limit,
    p_window_seconds: NOTIFICATION_TEST_RATE_LIMIT.windowSeconds,
  });
  const parsed = z.boolean().safeParse(result.data);
  return result.error === null && parsed.success ? parsed.data : null;
}

/** No input and `{}` both mean every address that is on; `{ recipientId }` names one address. */
const testNotificationSchema = z
  .strictObject({ recipientId: z.uuid().optional() })
  .nullable()
  .transform((input) => input?.recipientId ?? null);

/**
 * Sends the new-request email, marked as a test, to one address (on or paused) when the input
 * names it, else to every address that is on. It carries no request and no patient data. It
 * refuses when nothing is on, a few sends per admin per window are allowed, and the audit row
 * is written before anything is sent.
 */
export async function sendTestNotificationMutation(
  input: Json = null,
): Promise<TestNotificationResult> {
  const session = await requireRole("admin");
  const parsed = testNotificationSchema.safeParse(input);
  if (!parsed.success) {
    return recipientFailure("invalid", "That address isn't on the list anymore.");
  }
  const recipientId = parsed.data;
  const db = serviceClient();
  const link = portalUrl("/admin");
  if (link === null) {
    return recipientFailure(
      "unavailable",
      "The portal link isn't set up, so there is nothing to send.",
    );
  }

  const query = db.from("notification_recipients").select("id, email").order("email");
  const { data: recipients, error } = await (
    recipientId === null ? query.eq("active", true) : query.eq("id", recipientId)
  ).overrideTypes<{ id: string; email: string }[], { merge: false }>();
  if (error !== null) {
    return recipientFailure("unavailable", "The notification list couldn't be read.");
  }
  if (recipients.length === 0) {
    return recipientId === null
      ? recipientFailure("none_on", "No address is on, so there is nobody to send a test to.")
      : recipientFailure("not_found", "That address isn't on the list anymore.");
  }

  const allowed = await testSendAllowed(db, session.id);
  if (allowed === null) {
    return recipientFailure("unavailable", "The test email couldn't be sent.");
  }
  if (!allowed) {
    return recipientFailure(
      "limit",
      "A few test emails have gone out already. Try again in 10 minutes.",
    );
  }

  try {
    await recordAudit(db, {
      actorEmail: session.email,
      action: AUDIT_ACTIONS.RECIPIENTS_TEST_SEND,
      entity: "notification_recipients",
      entityId: null,
      detail: {
        recipient_count: recipients.length,
        recipient_ids: recipients.map((recipient) => recipient.id),
      },
    });
  } catch {
    return recipientFailure("unavailable", "The test email couldn't be sent.");
  }

  const outcomes = await sendTestNotifications(sendPortalEmail, randomUUID(), recipients, link);
  return {
    ok: true,
    recipientCount: recipients.length,
    accepted: outcomes.filter((outcome) => outcome.status === "accepted").length,
  };
}

export async function removeNotificationRecipientMutation(input: Json): Promise<RecipientResult> {
  const session = await requireRole("admin");
  const parsed = recipientIdInputSchema.safeParse(input);
  if (!parsed.success) {
    return recipientFailure("invalid", "That address isn't on the list anymore.");
  }

  const db = serviceClient();
  const mutation = await runRecipientMutationTransport(
    () =>
      db
        .rpc("portal_remove_notification_recipient", {
          p_actor_email: session.email,
          p_recipient_id: parsed.data.id,
        })
        .overrideTypes<boolean, { merge: false }>(),
    async () =>
      removeRecipientWithCompatibility(db, {
        actorEmail: session.email,
        recipientId: parsed.data.id,
      }),
  );

  if (mutation.transport === "compatibility") {
    if (!mutation.response.ok) {
      if (mutation.response.code === "not_found") {
        return recipientFailure("not_found", "That address isn't on the list anymore.");
      }
      return recipientFailure("unavailable", "That address couldn't be removed. Try again.");
    }
  } else if (mutation.response.error !== null) {
    if (recipientRpcFailureCode("remove", mutation.response.error.code) === "not_found") {
      return recipientFailure("not_found", "That address isn't on the list anymore.");
    }
    return recipientFailure("unavailable", "That address couldn't be removed. Try again.");
  }

  recipientsChanged();
  return { ok: true };
}
