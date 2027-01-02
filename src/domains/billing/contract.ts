import { z } from "zod";

import {
  commandInput,
  dateSchema,
  failureSchema,
  outcome,
  versionSchema,
} from "@/platform/contract";
import type { Person, ReadOutcome } from "@/platform/contract";

export const centsSchema = z
  .number()
  .int()
  .min(-Number.MAX_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);
const positiveCentsSchema = centsSchema.refine((amount) => amount > 0);
export const paymentMethodSchema = z.enum([
  "cash",
  "check",
  "card",
  "transfer",
  "external",
  "other",
]);
const referenceSchema = z.string().trim().min(1).max(120).nullable().default(null);
const existingAccount = {
  patientId: z.uuid(),
  /** The version a read of the account gave, which is `0` before its first entry. */
  expectedVersion: versionSchema,
  description: z.string().trim().min(1).max(500),
};
const optionalAssociation = {
  appointmentId: z.uuid().nullable().default(null),
  externalReference: referenceSchema,
};

const billingCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("charge"),
    ...existingAccount,
    ...optionalAssociation,
    amountCents: positiveCentsSchema,
    serviceDate: dateSchema,
  }),
  z.strictObject({
    kind: z.literal("payment"),
    ...existingAccount,
    ...optionalAssociation,
    amountCents: positiveCentsSchema,
    method: paymentMethodSchema,
  }),
  z.strictObject({
    kind: z.literal("adjustment"),
    ...existingAccount,
    ...optionalAssociation,
    amountCents: centsSchema.refine((amount) => amount !== 0),
  }),
  z.strictObject({
    kind: z.literal("refund"),
    ...existingAccount,
    amountCents: positiveCentsSchema,
    paymentId: z.uuid(),
    externalReference: referenceSchema,
  }),
  z.strictObject({ kind: z.literal("reverse"), ...existingAccount, entryId: z.uuid() }),
]);

export const billingCommandInputSchema = commandInput(billingCommandSchema);
export type BillingCommandInput = z.input<typeof billingCommandInputSchema>;

export const billingReadInputSchema = z.strictObject({
  patientId: z.uuid(),
  beforeVersion: versionSchema.nullable().default(null),
});

const BILLING_FAILURE_CODES = [
  "invalid_command",
  "unauthorized",
  "forbidden",
  "patient_not_found",
  "appointment_patient_mismatch",
  "entry_not_found",
  "entry_reversed",
  "payment_has_refunds",
  "refund_exceeds_payment",
  "amount_out_of_range",
  "stale_version",
  "idempotency_conflict",
  "unavailable",
  "pending",
] as const;
const billingFailureSchema = failureSchema(BILLING_FAILURE_CODES);

export const billingCommandOutcomeSchema = outcome(billingFailureSchema, {
  patientId: z.uuid(),
  entryId: z.uuid(),
  version: versionSchema,
});

type BillingFailureCode = (typeof BILLING_FAILURE_CODES)[number];

export const entryKindSchema = z.enum(["charge", "payment", "refund", "adjustment", "reversal"]);

export interface BillingEntry {
  readonly id: string;
  readonly patientId: string;
  readonly appointmentId: string | null;
  readonly kind: z.output<typeof entryKindSchema>;
  readonly amountCents: number;
  readonly resultingBalanceCents: number;
  readonly version: string;
  readonly description: string;
  readonly serviceDate: string | null;
  readonly method: z.output<typeof paymentMethodSchema> | null;
  readonly externalReference: string | null;
  readonly sourceEntryId: string | null;
  readonly reversedBy: string | null;
  readonly actor: Person;
  readonly occurredAt: string;
}

export type BillingCommandOutcome = z.output<typeof billingCommandOutcomeSchema>;
export type BillingReadOutcome = ReadOutcome<
  {
    readonly patientId: string;
    readonly currency: "USD";
    readonly balanceCents: number;
    readonly version: string;
    readonly entries: {
      readonly items: readonly BillingEntry[];
      readonly total: number;
      readonly nextVersion: string | null;
    };
  },
  BillingFailureCode
>;
