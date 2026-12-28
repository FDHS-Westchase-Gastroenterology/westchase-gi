import "server-only";

import { z } from "zod";

import { centsSchema, entryKindSchema, paymentMethodSchema } from "@/domains/billing/contract";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  codeIn,
  decimalIn,
  extensionOf,
  extReference,
  idFrom,
  integerIn,
  recordCode,
  refTo,
} from "@/platform/medplum/fhir";
import type { Account, Basic, ChargeItem, Stored } from "@/platform/medplum/fhir";
import { extensionUrl, IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import {
  code,
  day,
  decimal,
  fields,
  instant,
  native,
  orNull,
  reference,
  text,
  version,
  whole,
} from "@/platform/medplum/record-fields";
import type { RecordOf } from "@/platform/medplum/record-fields";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import type { Draft, Transaction } from "@/platform/medplum/transaction";
import { authorIn, authorRef, authorSchema } from "@/platform/session/member";

/* What a patient owes, as the entries that made it so. A charge is a `ChargeItem`; a payment, a
   refund, an adjustment and a reversal are a `Basic` each. An entry is written once and never
   changed: a mistake is answered by an entry that takes it back. The `Account` holds the balance
   the last entry left, and every read adds the entries up again to prove it. */

/** What an account holds, and every entry again: where it left the balance. */
const accountFacts = {
  balanceCents: decimal("balance-cents", centsSchema),
  /** The place of the entry in its account, and the account's version once it was there. */
  version: version("record-version"),
};
const accountFields = fields(accountFacts);

const entryFields = fields({
  patientId: native(z.string()),
  kind: native(entryKindSchema),
  /** What the entry did to the balance: a payment is below zero. */
  amountCents: decimal("amount-cents", centsSchema),
  ...accountFacts,
  at: instant("entered-at"),
  serviceDate: orNull(day("service-date")),
  method: orNull(code("payment-method", paymentMethodSchema)),
  externalReference: orNull(text("external-reference", z.string())),
  appointmentId: orNull(reference("appointment", "Appointment")),
  /** The payment a refund gives back, or the entry a reversal takes back. */
  sourceEntryId: native(z.string().nullable()),
  description: native(z.string().min(1)),
  by: native(authorSchema),
});
export type LedgerEntry = RecordOf<typeof entryFields>;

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

/** The record that holds an entry. */
export function toEntryRecord(
  entry: LedgerEntry,
  { account, source }: Standing,
): Draft<"Basic"> | Draft<"ChargeItem"> {
  const { kind, patientId, description, by, at } = entry;
  const extension = [
    ...entryFields.write(entry),
    ...(source === null ? [] : extReference("source-entry", holderOf(source.kind), source.id)),
  ];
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

function fromRecord(record: Stored<Basic> | Stored<ChargeItem>): StoredEntry {
  const source = extensionOf(record, "source-entry")?.valueReference;
  const entry = whole(entryFields.schema, {
    ...entryFields.read(record),
    patientId: idFrom(record.subject, "Patient"),
    kind: codeIn(record.code, SYSTEM.ledgerKind),
    sourceEntryId: idFrom(source, "Basic") ?? idFrom(source, "ChargeItem"),
    description: record.code.text,
    by: authorIn(record.resourceType === "Basic" ? record.author : record.enterer),
  });
  if (holderOf(entry.kind) !== record.resourceType) throw new MedplumFailure("integrity");
  return { ...entry, id: record.id };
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
  extension: accountFields.write(entry),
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
