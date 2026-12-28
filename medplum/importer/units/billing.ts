import { toAccount, toEntryRecord } from "@/domains/billing/server/ledger";
import type { LedgerEntry } from "@/domains/billing/server/ledger";
import { IDENTIFIER } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";

import { legacyId } from "../crosswalk";
import type { Crosswalk } from "../crosswalk";
import type { Step, Unit } from "../engine";
import type { People } from "../people";
import type { Row } from "../schema";

/* Every patient's ledger, entry by entry. An account is written with the balance its last entry
   in the same step left, so it adds up at every moment of the move. */

type EntryRow = Row<"patient_billing_entries">;

/** The most entries of one patient in one step. */
const PART = 200;
/** The most records in one step, a step's own evidence left aside. */
const STEP = 240;

const holderOf = ({ kind }: EntryRow) => (kind === "charge" ? "ChargeItem" : "Basic");

/** Packs ledgers into steps. A long one goes on in the next step, for no step may write its
 * account twice. */
function packed(ledgers: readonly (readonly EntryRow[])[]): readonly (readonly EntryRow[])[][] {
  const steps: (readonly EntryRow[])[][] = [];
  let room = 0;
  const put = (part: readonly EntryRow[], isMore: boolean) => {
    const needed = part.length + 1;
    const step = steps.at(-1);
    if (step === undefined || isMore || needed > room) {
      steps.push([part]);
      room = STEP - needed;
    } else {
      step.push(part);
      room -= needed;
    }
  };
  for (const entries of ledgers) {
    for (let start = 0; start < entries.length; start += PART) {
      put(entries.slice(start, start + PART), start > 0);
    }
  }
  return steps;
}

const toEntry = (row: EntryRow, ids: Crosswalk, people: People): LedgerEntry => ({
  patientId: ids.get("Patient", row.patient_id),
  appointmentId: row.appointment_id === null ? null : ids.get("Appointment", row.appointment_id),
  kind: row.kind,
  amountCents: row.amount_cents,
  balanceCents: row.resulting_balance_cents,
  version: row.version,
  description: row.description,
  serviceDate: row.service_date,
  method: row.payment_method,
  externalReference: row.external_reference,
  sourceEntryId: row.source_entry_id,
  by: people.author(row.actor_id, row.actor_email),
  at: row.occurred_at,
});

export const billing: Unit = {
  name: "billing",
  steps: ({ source, reader, ids, people }) => {
    const rows = source.rows("patient_billing_entries").toSorted((a, b) => a.version - b.version);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ledgers = [...Map.groupBy(rows, (row) => row.patient_id).values()];
    return packed(ledgers).map((parts): Step => async (tx) => {
      // Only the first ledger of a step can be one that goes on from the step before.
      const first = parts.at(0)?.at(0);
      const continued = first === undefined || first.version === 1 ? null : first.patient_id;
      const kept =
        continued === null
          ? null
          : await reader.only("Account", {
              identifier: token(IDENTIFIER.account, ids.get("Patient", continued)),
            });
      for (const part of parts) {
        const last = part.at(-1);
        if (last === undefined) continue;
        const current = last.patient_id === continued ? kept : null;
        const next = toAccount(toEntry(last, ids, people), current);
        const account =
          current === null ? tx.create({ ...next, id: undefined }) : tx.update(current, next);
        for (const row of part) {
          const given = byId.get(row.source_entry_id ?? "");
          const record = toEntryRecord(toEntry(row, ids, people), {
            account,
            source:
              given === undefined
                ? null
                : { id: ids.get(holderOf(given), given.id), kind: given.kind },
          });
          const reference = tx.create({ ...record, identifier: [legacyId(row.id)] });
          ids.promise(holderOf(row), row.id, reference);
        }
      }
    });
  },
};
