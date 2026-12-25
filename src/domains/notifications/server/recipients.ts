import "server-only";

import { createHmac, randomUUID } from "node:crypto";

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
import { attempt } from "@/platform/database/call";
import { serviceClient, serviceRoleKey } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import { sendPortalEmail } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import type { Json } from "@/platform/json";
import { assertAdmin } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import { ADDRESS_PATTERN } from "@/platform/text/mailbox";

import { sendTestNotifications } from "./intake-notification";
import {
  addRecipientWithCompatibility,
  removeRecipientWithCompatibility,
  toggleRecipientWithCompatibility,
} from "./recipient-compatibility";
import type {
  AddRecipientCompatibilityResult,
  ChangeRecipientCompatibilityResult,
} from "./recipient-compatibility";
import { sendRecipientConfirmation } from "./recipient-email";
import { addFailureCode, changeFailureCode, isRecipientRpcMissing } from "./recipient-rpc";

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

const GONE = "That address isn't on the list anymore.";
const NOT_CHANGED = "That change didn't save. Try again.";
const NOT_REMOVED = "That address couldn't be removed. Try again.";

export async function addRecipient(
  actor: Actor,
  input: Json,
  db: ServiceClient = serviceClient(),
): Promise<AddRecipientResult> {
  assertAdmin(actor);
  const parsed = addRecipientSchema.safeParse(input);
  if (!parsed.success) {
    return recipientFailure(
      "invalid",
      "Enter a complete email address. A label can be up to 120 characters.",
    );
  }

  const email = parsed.data.email.toLowerCase();
  const active = parsed.data.active ?? true;
  const label =
    parsed.data.label === undefined || parsed.data.label === "" ? null : parsed.data.label;
  const added = await insertRecipient(actor, { email, label, active }, db);
  if (!added.ok) {
    return added.code === "conflict"
      ? recipientFailure("conflict", "That address is already on the list.")
      : recipientFailure("unavailable", "That address couldn't be added. Try again.");
  }

  const delivery = await sendRecipientConfirmation(sendPortalEmail, {
    id: added.recipientId,
    email,
  });

  return { ok: true, delivery };
}

async function insertRecipient(
  actor: Actor,
  recipient: Readonly<{ email: string; label: string | null; active: boolean }>,
  db: ServiceClient,
): Promise<AddRecipientCompatibilityResult> {
  const added = await attempt(
    "portal_add_notification_recipient",
    {
      p_actor_email: actor.email,
      p_email: recipient.email,
      p_label: recipient.label,
      p_active: recipient.active,
    },
    z.string(),
    db,
  );
  if (added.ok) return { ok: true, recipientId: added.value };
  if (isRecipientRpcMissing(added.sqlstate))
    return addRecipientWithCompatibility(db, { actorEmail: actor.email, ...recipient });
  return { ok: false, code: addFailureCode(added.sqlstate) };
}

/**
 * An admin may correct a recipient label without remove-and-re-add
 * (which would re-send the confirmation email). The RPC owns the durable
 * write and its own `recipients.label_update` audit row.
 */
export async function relabelRecipient(
  actor: Actor,
  input: Json,
  db?: ServiceClient,
): Promise<UpdateRecipientLabelResult> {
  assertAdmin(actor);
  const parsed = updateRecipientLabelSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid" };
  }

  const trimmed = parsed.data.label === null ? null : parsed.data.label.trim();
  const label = trimmed === null || trimmed === "" ? null : trimmed;
  if (label !== null && (label.length < 1 || label.length > 120)) {
    return { ok: false, code: "invalid" };
  }

  const updated = await attempt(
    "portal_update_recipient_label",
    { p_actor_email: actor.email, p_recipient_id: parsed.data.recipientId, p_label: label },
    z.unknown(),
    db,
  );
  // A label that was already this one answers false, which is a success too.
  if (updated.ok) return { ok: true };
  if (updated.sqlstate === "22023") return { ok: false, code: "invalid" };
  return { ok: false, code: changeFailureCode(updated.sqlstate) };
}

/** Pausing and resuming an address is a settings change: admin-only, like every other. */
export async function toggleRecipient(
  actor: Actor,
  input: Json,
  db: ServiceClient = serviceClient(),
): Promise<RecipientResult> {
  assertAdmin(actor);
  const parsed = recipientStateSchema.safeParse(input);
  if (!parsed.success) return recipientFailure("invalid", GONE);

  const { recipientId, active } = parsed.data;
  const toggled = await attempt(
    "portal_toggle_notification_recipient",
    { p_actor_email: actor.email, p_recipient_id: recipientId, p_active: active },
    z.unknown(),
    db,
  );
  if (toggled.ok) return { ok: true };
  if (isRecipientRpcMissing(toggled.sqlstate))
    return changeResult(
      await toggleRecipientWithCompatibility(db, { actorEmail: actor.email, recipientId, active }),
      NOT_CHANGED,
    );
  return changeResult({ ok: false, code: changeFailureCode(toggled.sqlstate) }, NOT_CHANGED);
}

/** What staff read about a change to one address; `unavailable` says so in that change's words. */
function changeResult(
  change: Readonly<ChangeRecipientCompatibilityResult>,
  unavailable: string,
): RecipientResult {
  if (change.ok) return { ok: true };
  return recipientFailure(change.code, change.code === "not_found" ? GONE : unavailable);
}

/** Whether this admin may send another test, or null when that cannot be checked. */
async function testSendAllowed(actor: Actor, db: ServiceClient): Promise<boolean | null> {
  const claim = await attempt(
    "portal_check_intake_rate_limit",
    {
      p_client_hash: createHmac("sha256", serviceRoleKey())
        .update(TEST_SEND_HASH_DOMAIN)
        .update(actor.id)
        .digest("hex"),
      p_limit: NOTIFICATION_TEST_RATE_LIMIT.limit,
      p_window_seconds: NOTIFICATION_TEST_RATE_LIMIT.windowSeconds,
    },
    z.boolean(),
    db,
  );
  return claim.ok ? claim.value : null;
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
export async function sendTest(
  actor: Actor,
  input: Json = null,
  db: ServiceClient = serviceClient(),
): Promise<TestNotificationResult> {
  assertAdmin(actor);
  const parsed = testNotificationSchema.safeParse(input);
  if (!parsed.success) {
    return recipientFailure("invalid", GONE);
  }
  const recipientId = parsed.data;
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
      : recipientFailure("not_found", GONE);
  }

  const allowed = await testSendAllowed(actor, db);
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
    await recordAudit(
      {
        actorEmail: actor.email,
        action: AUDIT_ACTIONS.RECIPIENTS_TEST_SEND,
        entity: "notification_recipients",
        entityId: null,
        detail: {
          recipient_count: recipients.length,
          recipient_ids: recipients.map((recipient) => recipient.id),
        },
      },
      db,
    );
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

export async function removeRecipient(
  actor: Actor,
  input: Json,
  db: ServiceClient = serviceClient(),
): Promise<RecipientResult> {
  assertAdmin(actor);
  const parsed = recipientIdInputSchema.safeParse(input);
  if (!parsed.success) return recipientFailure("invalid", GONE);

  const recipientId = parsed.data.id;
  const removed = await attempt(
    "portal_remove_notification_recipient",
    { p_actor_email: actor.email, p_recipient_id: recipientId },
    z.unknown(),
    db,
  );
  if (removed.ok) return { ok: true };
  if (isRecipientRpcMissing(removed.sqlstate))
    return changeResult(
      await removeRecipientWithCompatibility(db, { actorEmail: actor.email, recipientId }),
      NOT_REMOVED,
    );
  return changeResult({ ok: false, code: changeFailureCode(removed.sqlstate) }, NOT_REMOVED);
}
