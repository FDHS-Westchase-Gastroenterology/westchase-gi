import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { z } from "zod";

import { clinicalListDatabaseSchema } from "@/domains/clinical/server/rows";
import { fromRow } from "@/platform/database/from-row";

const visitRow = fromRow(
  z.object({ patientId: z.string(), line2: z.string(), actor: z.object({ id: z.string() }) }),
  (row) => ({ actor: { id: row.actor_id } }),
);
const visit = { patient_id: "p", line_2: "l", actor_id: "a", unknown_column: 1 };

const UNSIGNED = {
  id: "00000000-0000-4000-8000-000000000002",
  patient_id: "00000000-0000-4000-8000-000000000001",
  appointment_id: null,
  record_kind: "note",
  title: "Fictional note",
  service_date: null,
  status: "draft",
  amends_id: null,
  amends_version: null,
  version: 1,
  author_id: "00000000-0000-4000-8000-000000000003",
  author_email: "staff@mock.com",
  signed_by: null,
  signed_by_email: null,
  signed_at: null,
  created_at: "2026-12-01T15:00:00+00:00",
  updated_at: "2026-12-01T15:00:00+00:00",
  updated_by: "00000000-0000-4000-8000-000000000003",
};
const reads = (columns: Readonly<{ signed_by?: string; signed_by_email?: number }>) =>
  clinicalListDatabaseSchema.safeParse({
    ok: true,
    patientId: UNSIGNED.patient_id,
    canSign: true,
    total: 1,
    records: [{ ...UNSIGNED, ...columns }],
    next: null,
  }).success;

void describe("fromRow", () => {
  void it("names columns as the contract does and drops the rest", () => {
    assert.deepEqual(visitRow.parse(visit), { patientId: "p", line2: "l", actor: { id: "a" } });
  });

  void it("does not let a key named like a field stand in for its column", () => {
    const { patient_id: _patientId, ...rest } = visit;
    assert.equal(visitRow.safeParse({ ...rest, patientId: "p" }).success, false);
    assert.equal(visitRow.parse({ ...visit, patientId: "other" }).patientId, "p");
  });

  void it("refuses what is not a row", () => {
    for (const value of [null, undefined, "row", []])
      assert.equal(visitRow.safeParse(value).success, false);
  });

  void it("checks the signer of an unsigned record, which its contract leaves out", () => {
    assert.equal(reads({}), true);
    assert.equal(reads({ signed_by: "nobody" }), false);
    assert.equal(reads({ signed_by_email: 7 }), false);
  });
});
