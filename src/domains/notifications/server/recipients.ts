import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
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
import { sendPortalEmail } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import type { Json, JsonObject } from "@/platform/json";
import { connectAs } from "@/platform/medplum/clients";
import { answerCommand } from "@/platform/medplum/command";
import { FhirReader } from "@/platform/medplum/search";
import { assertAdmin } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import { claimRateLimit } from "@/platform/store/rate-limits";
import { ADDRESS_PATTERN } from "@/platform/text/mailbox";

import { sendRecipientConfirmation, sendTestNotifications } from "./messages";
import { readPractice, recipientsOf, withRecipients } from "./practice-recipients";
import type { StoredRecipient } from "./practice-recipients";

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

/** Every address on the list, on or paused, oldest first. Throws when it cannot be read. */
export async function readRecipients(): Promise<Recipient[]> {
  // Ordinary staff accounts cannot read these addresses, so the settings service does.
  const practice = await readPractice(new FhirReader(await connectAs("settings")));
  return recipientsOf(practice).map(({ id, email, label, active }) => ({
    id,
    email,
    label,
    active,
  }));
}

function recipientFailure(code: RecipientFailureCode, error: string): RecipientFailure {
  return { ok: false, code, error };
}

const GONE = "That address isn't on the list anymore.";
const NOT_CHANGED = "That change didn't save. Try again.";
const NOT_REMOVED = "That address couldn't be removed. Try again.";
const NOT_ADDED = "That address couldn't be added. Try again.";
const NOT_CONFIRMED = "We couldn't confirm that change. Reload this page to see whether it saved.";
const NOT_SENT = "The test email couldn't be sent.";

const changeSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), recipientId: z.string() }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["conflict", "not_found", "pending", "unavailable"]),
  }),
]);
type Change = z.output<typeof changeSchema>;

type Edit =
  | { readonly refuse: "conflict" | "not_found" }
  | {
      readonly recipients: readonly StoredRecipient[];
      readonly recipientId: string;
      readonly details: JsonObject;
    };

/**
 * Changes the list. A settings change has no key of its own from the screen: each one says what
 * the list should hold, so doing it again after a lost answer changes nothing more.
 */
async function changeList(
  actor: Actor,
  action: { readonly name: string; readonly effect: "C" | "D" | "U"; readonly input: JsonObject },
  edit: (recipients: readonly StoredRecipient[], at: string) => Edit,
): Promise<Change> {
  return answerCommand(
    {
      identity: "settings",
      family: "recipients",
      actor: { kind: "staff", id: actor.id },
      key: randomUUID(),
      intent: {
        signing: { label: "recipient-command" },
        fields: () => ({ actorId: actor.id, action: action.name, command: action.input }),
      },
      reply: changeSchema,
      allow: (member) => member?.role === "admin",
      refusals: {
        forbidden: { ok: false, code: "unavailable" },
        conflict: { ok: false, code: "unavailable" },
      },
      decide: async ({ reader, tx, now }) => {
        const practice = await readPractice(reader);
        const edited = edit(recipientsOf(practice), now.toISOString());
        if ("refuse" in edited) return { refuse: { ok: false, code: edited.refuse } };
        const { recipients, recipientId, details } = edited;
        tx.update(practice, withRecipients(practice, recipients));
        return {
          answer: { ok: true, recipientId },
          audit: {
            action: action.name,
            effect: action.effect,
            about: [`Organization/${practice.id}`],
            details: { recipient_id: recipientId, ...details },
          },
        };
      },
    },
    { pending: { ok: false, code: "pending" }, unavailable: { ok: false, code: "unavailable" } },
  );
}

export async function addRecipient(actor: Actor, input: Json): Promise<AddRecipientResult> {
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
  const added = await changeList(
    actor,
    { name: AUDIT_ACTIONS.RECIPIENTS_ADD, effect: "C", input: { email, label, active } },
    (recipients, addedAt) => {
      if (recipients.some((recipient) => recipient.email === email)) return { refuse: "conflict" };
      const id = randomUUID();
      return {
        recipients: [...recipients, { id, email, label, active, addedAt }],
        recipientId: id,
        details: { active },
      };
    },
  );
  if (!added.ok) {
    if (added.code === "conflict") {
      return recipientFailure("conflict", "That address is already on the list.");
    }
    return added.code === "pending"
      ? recipientFailure("pending", NOT_CONFIRMED)
      : recipientFailure("unavailable", NOT_ADDED);
  }

  const delivery = await sendRecipientConfirmation(sendPortalEmail, {
    id: added.recipientId,
    email,
  });

  return { ok: true, delivery };
}

/** Changes one address on the list and leaves the others as they are. */
const editOne =
  (
    recipientId: string,
    next: (recipient: StoredRecipient) => StoredRecipient | null,
    details: (recipient: StoredRecipient) => JsonObject,
  ) =>
  (recipients: readonly StoredRecipient[]): Edit => {
    const current = recipients.find((recipient) => recipient.id === recipientId);
    if (current === undefined) return { refuse: "not_found" };
    const changed = next(current);
    return {
      recipientId,
      details: details(current),
      recipients: recipients.flatMap((recipient) =>
        recipient.id !== recipientId ? [recipient] : changed === null ? [] : [changed],
      ),
    };
  };

/**
 * An admin may correct a recipient label without remove-and-re-add
 * (which would re-send the confirmation email).
 */
export async function relabelRecipient(
  actor: Actor,
  input: Json,
): Promise<UpdateRecipientLabelResult> {
  assertAdmin(actor);
  const parsed = updateRecipientLabelSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid" };
  }

  const trimmed = parsed.data.label === null ? null : parsed.data.label.trim();
  const label = trimmed === null || trimmed === "" ? null : trimmed;
  if (label !== null && label.length > 120) {
    return { ok: false, code: "invalid" };
  }

  const { recipientId } = parsed.data;
  const changed = await changeList(
    actor,
    { name: "recipients.label_update", effect: "U", input: { recipientId, label } },
    editOne(
      recipientId,
      (recipient) => ({ ...recipient, label }),
      (recipient) => ({ changed: recipient.label !== label }),
    ),
  );
  if (changed.ok) return { ok: true };
  return { ok: false, code: changed.code === "conflict" ? "unavailable" : changed.code };
}

function changeResult(change: Change, unavailable: string): RecipientResult {
  if (change.ok) return { ok: true };
  if (change.code === "not_found") return recipientFailure("not_found", GONE);
  if (change.code === "pending") return recipientFailure("pending", NOT_CONFIRMED);
  return recipientFailure("unavailable", unavailable);
}

/** Pausing and resuming an address is a settings change: admin-only, like every other. */
export async function toggleRecipient(actor: Actor, input: Json): Promise<RecipientResult> {
  assertAdmin(actor);
  const parsed = recipientStateSchema.safeParse(input);
  if (!parsed.success) return recipientFailure("invalid", GONE);

  const { recipientId, active } = parsed.data;
  const changed = await changeList(
    actor,
    { name: AUDIT_ACTIONS.RECIPIENTS_TOGGLE, effect: "U", input: { recipientId, active } },
    editOne(
      recipientId,
      (recipient) => ({ ...recipient, active }),
      () => ({ active }),
    ),
  );
  return changeResult(changed, NOT_CHANGED);
}

export async function removeRecipient(actor: Actor, input: Json): Promise<RecipientResult> {
  assertAdmin(actor);
  const parsed = recipientIdInputSchema.safeParse(input);
  if (!parsed.success) return recipientFailure("invalid", GONE);

  const recipientId = parsed.data.id;
  const changed = await changeList(
    actor,
    { name: AUDIT_ACTIONS.RECIPIENTS_REMOVE, effect: "D", input: { recipientId } },
    editOne(
      recipientId,
      () => null,
      () => ({}),
    ),
  );
  return changeResult(changed, NOT_REMOVED);
}

/** No input and `{}` both mean every address that is on; `{ recipientId }` names one address. */
const testNotificationSchema = z
  .strictObject({ recipientId: z.uuid().optional() })
  .nullable()
  .transform((input) => input?.recipientId ?? null);

/** Records that a test is about to be sent. Nothing is sent unless this was saved. */
async function recordTest(actor: Actor, recipientIds: readonly string[]): Promise<boolean> {
  const saved = await answerCommand(
    {
      identity: "settings",
      family: "recipient-test",
      actor: { kind: "staff", id: actor.id },
      key: randomUUID(),
      intent: {
        signing: { label: "recipient-command" },
        fields: () => ({
          actorId: actor.id,
          action: AUDIT_ACTIONS.RECIPIENTS_TEST_SEND,
          command: { recipientIds: [...recipientIds] },
        }),
      },
      reply: z.boolean(),
      allow: (member) => member?.role === "admin",
      refusals: { forbidden: false, conflict: false },
      decide: async ({ reader }) => {
        const practice = await readPractice(reader);
        return {
          answer: true,
          audit: {
            action: AUDIT_ACTIONS.RECIPIENTS_TEST_SEND,
            effect: "E",
            about: [`Organization/${practice.id}`],
            details: { recipient_count: recipientIds.length, recipient_ids: [...recipientIds] },
          },
        };
      },
    },
    { pending: false, unavailable: false },
  );
  return saved;
}

/**
 * Sends the new-request email, marked as a test, to one address (on or paused) when the input
 * names it, else to every address that is on. It carries no request and no patient data. It
 * refuses when nothing is on, a few sends per admin per window are allowed, and the audit entry
 * is saved before anything is sent.
 */
export async function sendTest(actor: Actor, input: Json = null): Promise<TestNotificationResult> {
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

  let listed: Recipient[];
  try {
    listed = await readRecipients();
  } catch {
    return recipientFailure("unavailable", "The notification list couldn't be read.");
  }
  const recipients = listed.filter((recipient) =>
    recipientId === null ? recipient.active : recipient.id === recipientId,
  );
  if (recipients.length === 0) {
    return recipientId === null
      ? recipientFailure("none_on", "No address is on, so there is nobody to send a test to.")
      : recipientFailure("not_found", GONE);
  }

  const allowed = await claimRateLimit(NOTIFICATION_TEST_RATE_LIMIT, actor.id);
  if (allowed === null) return recipientFailure("unavailable", NOT_SENT);
  if (!allowed) {
    return recipientFailure(
      "limit",
      "A few test emails have gone out already. Try again in 10 minutes.",
    );
  }

  if (
    !(await recordTest(
      actor,
      recipients.map(({ id }) => id),
    ))
  ) {
    return recipientFailure("unavailable", NOT_SENT);
  }

  const outcomes = await sendTestNotifications(sendPortalEmail, randomUUID(), recipients, link);
  return {
    ok: true,
    recipientCount: recipients.length,
    accepted: outcomes.filter((outcome) => outcome.status === "accepted").length,
  };
}
