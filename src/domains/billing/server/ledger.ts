import "server-only";

import { z } from "zod";

import { centsSchema, entryKindSchema, paymentMethodSchema } from "@/domains/billing/contract";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  codeIn,
  codeOf,
  dateIn,
  decimalIn,
  extCode,
  extDate,
  extDecimal,
  extensionOf,
  extInstant,
  extInteger,
  extReference,
  extString,
  idFrom,
  instantIn,
  integerIn,
  recordCode,
  referenceIn,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Account, Basic, ChargeItem, Stored } from "@/platform/medplum/fhir";
import { extensionUrl, IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import type { Draft, Transaction } from "@/platform/medplum/transaction";
import { authorIn, authorRef } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";

/* What a patient owes, as the entries that made it so. A charge is a `ChargeItem`; a payment, a
   refund, an adjustment and a reversal are a `Basic` each. An entry is written once and never
   changed: a mistake is answered by an entry that takes it back. The `Account` holds the balance
   the last entry left, and every read adds the entries up again to prove it. */

export interface LedgerEntry {
  readonly patientId: string;
  readonly appointmentId: string | null;
  readonly kind: z.output<typeof entryKindSchema>;
  /** What the entry did to the balance: a payment is below zero. */
  readonly amountCents: number;
  readonly balanceCents: number;
  /** The place of the entry in its account, and the account's version once it was there. */
  readonly version: number;
  readonly description: string;
  readonly serviceDate: string | null;
  readonly method: z.output<typeof paymentMethodSchema> | null;
  readonly externalReference: string | null;
  /** The payment a refund gives back, or the entry a reversal takes back. */
  readonly sourceEntryId: string | null;
  readonly by: Author;
  readonly at: string;
}

export interface StoredEntry extends LedgerEntry {
  readonly id: string;
}

export interface Ledger {
  readonly balanceCents: number;
  /** Zero until the first entry. */
  readonly version: number;
  /** Every entry, the first one first. */
  readonly entries: readonly StoredEntry[];
  /** Null until the first entry. */
  readonly account: Stored<Account> | null;
}

/** The type of record that holds an entry of a kind. */
const holderOf = (kind: LedgerEntry["kind"]) => (kind === "charge" ? "ChargeItem" : "Basic");

const kindCoding = (kind: LedgerEntry["kind"]) => ({ system: SYSTEM.ledgerKind, code: kind });

/** What an entry stands in: its account, and the earlier entry it gives or takes back. */
interface Standing {
  readonly account: string;
  readonly source: Pick<StoredEntry, "id" | "kind"> | null;
}

const extensionsFor = (entry: LedgerEntry, source: Standing["source"]) => [
  ...extDecimal("amount-cents", entry.amountCents),
  ...extDecimal("balance-cents", entry.balanceCents),
  ...extInteger("record-version", entry.version),
  ...extInstant("entered-at", entry.at),
  ...extDate("service-date", entry.serviceDate),
  ...extCode("payment-method", entry.method),
  ...extString("external-reference", entry.externalReference),
  ...extReference("appointment", "Appointment", entry.appointmentId),
  ...(source === null ? [] : extReference("source-entry", holderOf(source.kind), source.id)),
];

/** The record that holds an entry. */
export function toEntryRecord(
  entry: LedgerEntry,
  { account, source }: Standing,
): Draft<"Basic"> | Draft<"ChargeItem"> {
  const { kind, patientId, description, by, at } = entry;
  const extension = extensionsFor(entry, source);
  if (kind === "charge") {
    return {
      resourceType: "ChargeItem",
      id: undefined,
      status: "billable",
      account: [{ reference: account }],
      code: { coding: [kindCoding(kind)], text: description },
      subject: refTo("Patient", patientId),
      enterer: authorRef(by),
      enteredDate: at,
      extension,
    };
  }
  return {
    resourceType: "Basic",
    id: undefined,
    code: {
      coding: [...(recordCode(RECORD.ledgerEntry).coding ?? []), kindCoding(kind)],
      text: description,
    },
    subject: refTo("Patient", patientId),
    author: authorRef(by),
    extension: [
      ...extension,
      { url: extensionUrl("account"), valueReference: { reference: account } },
    ],
  };
}

const entrySchema = z.object({
  id: z.string(),
  patientId: z.string(),
  appointmentId: z.string().nullable(),
  kind: entryKindSchema,
  amountCents: centsSchema,
  balanceCents: centsSchema,
  version: z.int().positive(),
  description: z.string().min(1),
  serviceDate: z.iso.date().nullable(),
  method: paymentMethodSchema.nullable(),
  externalReference: z.string().nullable(),
  sourceEntryId: z.string().nullable(),
  by: z.union([z.object({ id: z.string() }), z.object({ email: z.string() })]),
  at: z.iso.datetime(),
});

function fromRecord(record: Stored<Basic> | Stored<ChargeItem>): StoredEntry {
  const source = extensionOf(record, "source-entry")?.valueReference;
  const parsed = entrySchema.safeParse({
    id: record.id,
    patientId: idFrom(record.subject, "Patient"),
    appointmentId: referenceIn(record, "appointment", "Appointment"),
    kind: codeIn(record.code, SYSTEM.ledgerKind),
    amountCents: decimalIn(record, "amount-cents"),
    balanceCents: decimalIn(record, "balance-cents"),
    version: integerIn(record, "record-version"),
    description: record.code.text,
    serviceDate: dateIn(record, "service-date"),
    method: codeOf(record, "payment-method"),
    externalReference: stringIn(record, "external-reference"),
    sourceEntryId: idFrom(source, "Basic") ?? idFrom(source, "ChargeItem"),
    by: authorIn(record.resourceType === "Basic" ? record.author : record.enterer),
    at: instantIn(record, "entered-at"),
  });
  if (!parsed.success || holderOf(parsed.data.kind) !== record.resourceType) {
    throw new MedplumFailure("integrity");
  }
  return parsed.data;
}

/** Whether every entry follows from the one before it, and the account from the last. */
function addsUp({ entries, balanceCents, version }: Omit<Ledger, "account">): boolean {
  let balance = 0;
  for (const [index, entry] of entries.entries()) {
    balance += entry.amountCents;
    if (entry.version !== index + 1 || entry.balanceCents !== balance) return false;
  }
  return balance === balanceCents && entries.length === version;
}

const accountOf = (patientId: string) => token(IDENTIFIER.account, patientId);

/** A patient's whole ledger. One that does not add up is an incident, never a balance. */
export async function readLedger(reader: FhirReader, patientId: string): Promise<Ledger> {
  const subject = `Patient/${patientId}`;
  const [account, charges, others] = await Promise.all([
    reader.only("Account", { identifier: accountOf(patientId) }),
    reader.all("ChargeItem", { subject }),
    reader.all("Basic", { code: token(SYSTEM.record, RECORD.ledgerEntry), subject }),
  ]);
  const entries = [...charges.matches, ...others.matches]
    .map((record) => fromRecord(record))
    .toSorted((a, b) => a.version - b.version);
  const ledger = {
    entries,
    balanceCents: account === null ? 0 : decimalIn(account, "balance-cents"),
    version: account === null ? 0 : integerIn(account, "record-version"),
  };
  const { balanceCents, version } = ledger;
  if (balanceCents === null || version === null || !addsUp({ entries, balanceCents, version })) {
    throw new MedplumFailure("integrity");
  }
  return { entries, balanceCents, version, account };
}

/** A patient's account as an entry leaves it. */
export const toAccount = (
  entry: Pick<LedgerEntry, "balanceCents" | "patientId" | "version">,
  current: Account | null,
): Account => ({
  ...current,
  resourceType: "Account",
  status: "active",
  identifier: [{ system: IDENTIFIER.account, value: entry.patientId }],
  subject: [refTo("Patient", entry.patientId)],
  extension: [
    ...extDecimal("balance-cents", entry.balanceCents),
    ...extInteger("record-version", entry.version),
  ],
});

/** Adds an entry and moves the account to the balance it leaves. */
export function post(
  tx: Transaction,
  { account }: Ledger,
  { entry, source }: { readonly entry: LedgerEntry; readonly source: StoredEntry | null },
): { readonly entry: string; readonly account: string } {
  const next = toAccount(entry, account);
  const reference =
    account === null ? tx.create({ ...next, id: undefined }) : tx.update(account, next);
  return {
    entry: tx.create(toEntryRecord(entry, { account: reference, source })),
    account: reference,
  };
}
