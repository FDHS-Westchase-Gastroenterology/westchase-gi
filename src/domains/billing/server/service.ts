import "server-only";

import {
  billingCommandInputSchema,
  billingCommandOutcomeSchema,
  billingReadInputSchema,
} from "@/domains/billing/contract";
import type {
  BillingCommandInput,
  BillingCommandOutcome,
  BillingReadInput,
  BillingReadOutcome,
} from "@/domains/billing/contract";
import { call } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import { signCommand } from "@/platform/database/command-signature";
import type { Actor } from "@/platform/session/auth";

import { billingReadDatabaseSchema } from "./rows";

/** A patient's balance and one page of the entries behind it, newest first. */
export async function readPatientBilling(
  actor: Actor,
  input: Readonly<BillingReadInput>,
  db?: CallConnection,
): Promise<BillingReadOutcome> {
  const parsed = billingReadInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return call(
    "portal_read_patient_billing",
    {
      p_actor_id: actor.id,
      p_patient_id: parsed.data.patientId,
      p_before_version: parsed.data.beforeVersion,
    },
    billingReadDatabaseSchema,
    db,
  );
}

/** Records one entry on a patient's account, or reverses one. */
export async function executeBillingCommand(
  actor: Actor,
  input: Readonly<BillingCommandInput>,
  db?: CallConnection,
): Promise<BillingCommandOutcome> {
  const parsed = billingCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { idempotencyKey, command } = parsed.data;
  const fingerprint = signCommand({ label: "billing-command" }, { actorId: actor.id, command });
  if (fingerprint === null) return { ok: false, code: "unavailable" };
  return call(
    "portal_execute_billing_command",
    {
      p_actor_id: actor.id,
      p_idempotency_key: idempotencyKey,
      p_fingerprint: fingerprint,
      p_command: command,
    },
    billingCommandOutcomeSchema,
    db,
  );
}
