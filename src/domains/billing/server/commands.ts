import "server-only";

import type { z } from "zod";

import { billingCommandInputSchema, billingCommandOutcomeSchema } from "@/domains/billing/contract";
import type { BillingCommandInput, BillingCommandOutcome } from "@/domains/billing/contract";
import { answerCommand } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import type { CommandIntent } from "@/platform/medplum/command-signature";
import { idFrom } from "@/platform/medplum/fhir";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import type { Member } from "@/platform/session/member";

import { post, readLedger } from "./ledger";
import type { Ledger, LedgerEntry, StoredEntry } from "./ledger";

type Command = z.output<typeof billingCommandInputSchema>["command"];
type Failure = Extract<BillingCommandOutcome, { ok: false }>;

const BILLING_SIGNING = { label: "billing-command" } as const;

/** What a billing command promises to be. */
export const billingIntent = (actor: Pick<Actor, "id">, command: Command): CommandIntent => ({
  signing: BILLING_SIGNING,
  fields: () => ({ actorId: actor.id, command }),
});

const refuse = (code: Failure["code"], currentVersion?: number) => ({
  refuse: {
    ok: false as const,
    code,
    ...(currentVersion === undefined ? {} : { currentVersion: String(currentVersion) }),
  },
});
type Refusal = ReturnType<typeof refuse>;

/** Anyone on the staff may record a charge or a payment; what undoes one takes an administrator. */
const mayPost = (command: Command, member: Member | null) =>
  member?.role === "admin" || command.kind === "charge" || command.kind === "payment";

/** What an entry says beyond who made it and where it stands in the account. */
type Posting = Pick<
  LedgerEntry,
  "amountCents" | "appointmentId" | "externalReference" | "kind" | "method" | "serviceDate"
> & { readonly source: StoredEntry | null };

const reversalOf = ({ entries }: Ledger, id: string) =>
  entries.find(({ kind, sourceEntryId }) => kind === "reversal" && sourceEntryId === id);

/** The refunds of a payment that still stand. */
const refundsOf = (ledger: Ledger, id: string) =>
  ledger.entries.filter(
    ({ kind, sourceEntryId, id: refund }) =>
      kind === "refund" && sourceEntryId === id && reversalOf(ledger, refund) === undefined,
  );

function giveBack(
  ledger: Ledger,
  command: Extract<Command, { kind: "refund" }>,
  source: StoredEntry,
): Posting | Refusal {
  if (source.kind !== "payment") return refuse("invalid_command");
  const refunded = refundsOf(ledger, source.id).reduce(
    (sum, refund) => sum + refund.amountCents,
    0,
  );
  if (command.amountCents > -source.amountCents - refunded) {
    return refuse("refund_exceeds_payment");
  }
  return {
    kind: "refund",
    amountCents: command.amountCents,
    appointmentId: source.appointmentId,
    externalReference: command.externalReference,
    method: source.method,
    serviceDate: null,
    source,
  };
}

function takeBack(ledger: Ledger, source: StoredEntry): Posting | Refusal {
  if (source.kind === "reversal") return refuse("invalid_command");
  if (refundsOf(ledger, source.id).length > 0) return refuse("payment_has_refunds");
  return {
    kind: "reversal",
    // Zero has no sign to flip, and no entry is of zero.
    amountCents: -source.amountCents,
    appointmentId: source.appointmentId,
    externalReference: null,
    method: null,
    serviceDate: null,
    source,
  };
}

/** The entry a command asks for, or the reason there can be none. */
async function posting(
  reader: FhirReader,
  ledger: Ledger,
  command: Command,
): Promise<Posting | Refusal> {
  if (command.kind === "refund" || command.kind === "reverse") {
    const id = command.kind === "refund" ? command.paymentId : command.entryId;
    const source = ledger.entries.find((entry) => entry.id === id);
    if (source === undefined) return refuse("entry_not_found");
    if (reversalOf(ledger, id) !== undefined) return refuse("entry_reversed");
    return command.kind === "refund" ? giveBack(ledger, command, source) : takeBack(ledger, source);
  }
  const { kind, amountCents, appointmentId, externalReference, patientId } = command;
  if (appointmentId !== null) {
    const visit = await reader.read("Appointment", appointmentId);
    const theirs = visit?.participant.some(({ actor }) => idFrom(actor, "Patient") === patientId);
    if (theirs !== true) return refuse("appointment_patient_mismatch");
  }
  return {
    kind,
    amountCents: kind === "payment" ? -amountCents : amountCents,
    appointmentId,
    externalReference,
    method: kind === "payment" ? command.method : null,
    serviceDate: kind === "charge" ? command.serviceDate : null,
    source: null,
  };
}

async function decide(
  { reader, tx, now, member }: CommandState,
  command: Command,
): Promise<Decision<BillingCommandOutcome>> {
  if (member === null) return refuse("unauthorized");
  if (!mayPost(command, member)) return refuse("forbidden");
  const { patientId, description } = command;
  // An archived patient's balance can still be settled.
  if ((await reader.read("Patient", patientId)) === null) return refuse("patient_not_found");
  const ledger = await readLedger(reader, patientId);
  if (String(ledger.version) !== command.expectedVersion) {
    return refuse("stale_version", ledger.version);
  }
  const wanted = await posting(reader, ledger, command);
  if ("refuse" in wanted) return wanted;

  const { source, ...rest } = wanted;
  const balanceCents = ledger.balanceCents + rest.amountCents;
  if (!Number.isSafeInteger(balanceCents)) return refuse("amount_out_of_range");
  const version = ledger.version + 1;
  const entry = {
    ...rest,
    patientId,
    description,
    balanceCents,
    version,
    sourceEntryId: source?.id ?? null,
    by: { id: member.id },
    at: now.toISOString(),
  };
  const posted = post(tx, ledger, { entry, source });
  return {
    answer: { ok: true, patientId, entryId: posted.entry, version: String(version) },
    audit: {
      action: `billing.${command.kind}`,
      effect: "C",
      about: [posted.entry, posted.account],
      details: { version },
      patientId,
    },
  };
}

/**
 * Adds one entry to a patient's account. Nothing here takes a card or moves money: it records what
 * was charged, and what was paid somewhere else.
 */
export async function executeBillingCommand(
  actor: Pick<Actor, "id">,
  input: BillingCommandInput,
): Promise<BillingCommandOutcome> {
  const parsed = billingCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { idempotencyKey, command } = parsed.data;
  return answerCommand(
    {
      identity: "billing",
      family: "billing",
      actor: { kind: "staff", id: actor.id },
      key: idempotencyKey,
      intent: billingIntent(actor, command),
      reply: billingCommandOutcomeSchema,
      allow: (member) => member !== null && member.onboardedAt !== null,
      refusals: {
        forbidden: { ok: false, code: "unauthorized" },
        conflict: { ok: false, code: "idempotency_conflict" },
      },
      // Someone who may no longer do this may not have it repeated to them either.
      recheck: async ({ member }) =>
        Promise.resolve(mayPost(command, member) ? null : refuse("forbidden").refuse),
      decide: async (state) => decide(state, command),
    },
    { pending: { ok: false, code: "pending" }, unavailable: { ok: false, code: "unavailable" } },
  );
}
