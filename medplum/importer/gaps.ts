import type { Json, JsonObject } from "@/platform/json";

import { canonicalJson } from "../operator/definitions";
import { none } from "./compare";
import type { Finding } from "./compare";
import type { Row } from "./schema";
import type { Source } from "./source";

/* What an export contradicts itself about. The former database refused all of this, so anything
   found here was changed by hand or lost on the way, and has to be understood before the move:
   afterwards the comparison would find both sides equally wrong. */

interface Versioned {
  readonly id: string;
  readonly version: number;
}

/** Records whose history is not one entry for each of their versions. */
function brokenHistories(records: readonly Versioned[], history: readonly Versioned[]) {
  const versionsOf = Map.groupBy(history, ({ id }) => id);
  const known = new Set(records.map(({ id }) => id));
  return [
    ...records.flatMap(({ id, version }) => {
      const versions = (versionsOf.get(id) ?? [])
        .map((entry) => entry.version)
        .toSorted((a, b) => a - b);
      const isWhole = versions.length === version && versions.every((one, at) => one === at + 1);
      return isWhole ? [] : [id];
    }),
    ...[...versionsOf.keys()].filter((id) => !known.has(id)),
  ];
}

/** What the last entry of a record's history says has to be what the record says. A value both
 * have in other words, such as a time in another zone, is the same value. */
function strayRecords(
  records: readonly (Versioned & JsonObject)[],
  history: readonly (Versioned & { readonly after: JsonObject })[],
  names: readonly string[],
): readonly string[] {
  const last = new Map(history.map((entry) => [`${entry.id}/${entry.version}`, entry.after]));
  return records.flatMap((record) => {
    const after = last.get(`${record.id}/${record.version}`);
    // A history with a gap is told above.
    if (after === undefined) return [];
    const isSame = names.every((name) => plain(record[name]) === plain(after[name]));
    return isSame ? [] : [record.id];
  });
}

const TIME = /^\d{4}-\d\d-\d\dT/u;
const plain = (value: Json | undefined): string =>
  typeof value === "string" && TIME.test(value)
    ? new Date(value).toISOString()
    : canonicalJson(value ?? null);

const PATIENT_FACTS = ["name", "date_of_birth", "phone", "email", "archived_at"];
const VISIT_FACTS = [
  "patient_id",
  "provider_id",
  "location_id",
  "appointment_type_id",
  "starts_at",
  "ends_at",
  "duration_minutes",
  "buffer_before_minutes",
  "buffer_after_minutes",
  "status",
  "reason",
];
const CLINICAL_FACTS = [
  "patient_id",
  "appointment_id",
  "record_kind",
  "title",
  "service_date",
  "note_text",
  "document_source",
  "document_reference",
  "document_sha256",
  "status",
  "amends_id",
  "amends_version",
  "author_id",
  "author_email",
  "signed_by",
  "signed_by_email",
  "signed_at",
  "error_reason",
];

/** Requests that are not where their last decision left them. */
function strayRequests({ rows }: Source): readonly string[] {
  const last = new Map<string, Row<"request_transitions">>();
  for (const row of rows("request_transitions")) {
    const known = last.get(row.request_id);
    if (known === undefined || known.resulting_version < row.resulting_version) {
      last.set(row.request_id, row);
    }
  }
  return rows("requests").flatMap(({ id, status, version }) => {
    const decision = last.get(id);
    const isStray =
      decision !== undefined &&
      (decision.to_state !== status || decision.resulting_version > version);
    return isStray ? [id] : [];
  });
}

/** Requests whose attempts to call are not each told by an event of their own. */
function untoldCalls({ rows }: Source): readonly string[] {
  const attempts = (list: readonly { readonly request_id: string }[]) =>
    new Map([...Map.groupBy(list, (row) => row.request_id)].map(([id, all]) => [id, all.length]));
  const decided = attempts(
    rows("request_transitions").filter(({ command }) => command === "record_contact_attempt"),
  );
  const told = attempts(rows("request_events").filter(({ type }) => type === "contact_attempt"));
  return rows("requests").flatMap(({ id }) => (decided.get(id) === told.get(id) ? [] : [id]));
}

/** Accounts whose balance is not the sum of their entries. */
function wrongBalances({ rows }: Source): readonly string[] {
  const entriesOf = Map.groupBy(rows("patient_billing_entries"), (row) => row.patient_id);
  return rows("patient_billing_accounts").flatMap(({ patient_id: id, balance_cents: balance }) => {
    const entries = (entriesOf.get(id) ?? []).toSorted((a, b) => a.version - b.version);
    let sum = 0;
    const isExact = entries.every((entry) => {
      sum += entry.amount_cents;
      return entry.resulting_balance_cents === sum;
    });
    return isExact && sum === balance ? [] : [id];
  });
}

export function findGaps(source: Source): readonly Finding[] {
  const { rows } = source;
  return [
    none(
      "patients that differ from their history",
      strayRecords(
        rows("patients"),
        rows("patient_revisions").map((row) => ({
          id: row.patient_id,
          version: row.version,
          after: row.after_record,
        })),
        PATIENT_FACTS,
      ),
    ),
    none(
      "visits that differ from their history",
      strayRecords(
        rows("appointments"),
        rows("scheduling_changes")
          .filter(({ entity }) => entity === "appointment")
          .map((row) => ({ id: row.entity_id, version: row.version, after: row.after_record })),
        VISIT_FACTS,
      ),
    ),
    none(
      "clinical records that differ from their history",
      strayRecords(
        rows("patient_clinical_records"),
        rows("patient_clinical_revisions").map((row) => ({
          id: row.record_id,
          version: row.version,
          after: row.after_record,
        })),
        CLINICAL_FACTS,
      ),
    ),
    none(
      "patients without a whole history",
      brokenHistories(
        rows("patients"),
        rows("patient_revisions").map(({ patient_id: id, version }) => ({ id, version })),
      ),
    ),
    none(
      "visits without a whole history",
      brokenHistories(
        rows("appointments"),
        rows("scheduling_changes")
          .filter(({ entity }) => entity === "appointment")
          .map(({ entity_id: id, version }) => ({ id, version })),
      ),
    ),
    none(
      "clinical records without a whole history",
      brokenHistories(
        rows("patient_clinical_records"),
        rows("patient_clinical_revisions").map(({ record_id: id, version }) => ({ id, version })),
      ),
    ),
    none(
      "ledgers without a whole history",
      brokenHistories(
        rows("patient_billing_accounts").map(({ patient_id: id, version }) => ({ id, version })),
        rows("patient_billing_entries").map(({ patient_id: id, version }) => ({ id, version })),
      ),
    ),
    none("ledgers that do not add up", wrongBalances(source)),
    none("requests that are not where their last decision left them", strayRequests(source)),
    none("requests with calls that are told only once", untoldCalls(source)),
  ];
}
