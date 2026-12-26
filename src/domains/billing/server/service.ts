import "server-only";

import {
  billingCommandInputSchema,
  billingCommandOutcomeSchema,
  billingReadInputSchema,
} from "@/domains/billing/contract";
import { checkedCall } from "@/platform/database/checked-call";
import { checkedCommand } from "@/platform/database/command";

import { billingReadDatabaseSchema } from "./rows";

/** A patient's balance and one page of the entries behind it, newest first. */
export const readPatientBilling = checkedCall({
  name: "portal_read_patient_billing",
  input: billingReadInputSchema,
  args: (actor, input) => ({
    p_actor_id: actor.id,
    p_patient_id: input.patientId,
    p_before_version: input.beforeVersion,
  }),
  reply: billingReadDatabaseSchema,
});

/** Records one entry on a patient's account, or reverses one. */
export const executeBillingCommand = checkedCommand({
  name: "portal_execute_billing_command",
  label: "billing-command",
  input: billingCommandInputSchema,
  reply: billingCommandOutcomeSchema,
});
