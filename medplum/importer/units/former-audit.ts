import type { Row } from "../schema";

/* The former portal kept two accounts of most changes: a row of its audit log, and the change with
   what was before and after. They are told as one event, which keeps the audit row's id. */

const nameOf = (entityId: string, version: number) => `${entityId}/${version}`;

/** Finds the audit row of a change to one kind of record by the version it made. */
export function auditIdsBy(
  rows: readonly Row<"audit_log">[],
  entity: string,
): (entityId: string, version: number) => string | null {
  const byChange = new Map(
    rows.flatMap((row) =>
      row.entity === entity && row.entity_id !== null && typeof row.detail.version === "number"
        ? [[nameOf(row.entity_id, row.detail.version), row.id] as const]
        : [],
    ),
  );
  const find = (entityId: string, version: number): string | null =>
    byChange.get(nameOf(entityId, version)) ?? null;
  return find;
}
