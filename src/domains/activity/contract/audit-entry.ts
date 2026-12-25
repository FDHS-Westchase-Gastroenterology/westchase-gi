import type { Json } from "@/platform/json";

export interface AuditLogRow {
  id: string;
  actor_email: string;
  action: string;
  entity: string;
  entity_id: string | null;
  detail: Json;
  at: string;
  source: string | null;
  correlation_id: string | null;
  created_at: string;
  updated_at: string;
}

/** The audit_log columns the Technical record reads. */
export type AuditEntry = Readonly<
  Pick<AuditLogRow, "id" | "actor_email" | "action" | "entity" | "entity_id" | "detail" | "at">
>;
