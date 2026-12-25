import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import type { AuditAction } from "@/domains/activity/contract/audit-actions";
import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import type { JsonObject } from "@/platform/json";

interface AuditWrite {
  actorEmail: string;
  action: AuditAction;
  entity: string;
  entityId: string | null;
  detail?: JsonObject;
}

/** The row an outside change began under, and what its outcome row repeats. */
export interface ExternalAudit {
  id: string;
  actorEmail: string;
  correlationId: string;
}

function isPreProvenanceSchema(error: Readonly<{ code?: string } | null>): boolean {
  return error?.code === "PGRST204";
}

function auditRows(entry: Readonly<AuditWrite>, correlationId: string) {
  const legacy = {
    actor_email: entry.actorEmail,
    action: entry.action,
    entity: entry.entity,
    entity_id: entry.entityId,
    detail: entry.detail ?? {},
  };
  return { legacy, current: { ...legacy, source: "staff", correlation_id: correlationId } };
}

async function insertAuditRow(
  entry: Readonly<AuditWrite>,
  correlationId: string,
  failurePrefix: string,
  client: ServiceClient,
): Promise<void> {
  const { current, legacy } = auditRows(entry, correlationId);
  let { error } = await client.from("audit_log").insert(current);
  if (isPreProvenanceSchema(error)) {
    ({ error } = await client.from("audit_log").insert(legacy));
  }
  if (error !== null) throw new Error(`${failurePrefix}: ${error.code}`);
}

/**
 * Every staff-visible mutation writes exactly one audit row. Failures are
 * surfaced to the caller — a mutation whose audit write failed should be
 * treated as a failed mutation, not silently unaudited.
 */
export async function recordAudit(
  entry: Readonly<AuditWrite>,
  client: ServiceClient = serviceClient(),
): Promise<void> {
  await insertAuditRow(entry, randomUUID(), "Audit write failed", client);
}

/**
 * Records an outside change (a GitHub call) before it is made, as `pending`. The log is
 * append-only, so this row never changes: `finishExternalAudit` records the outcome in a row
 * of its own that points back here.
 */
export async function beginExternalAudit(
  entry: Readonly<AuditWrite>,
  client: ServiceClient = serviceClient(),
): Promise<ExternalAudit> {
  const correlationId = randomUUID();
  const { current, legacy } = auditRows(
    { ...entry, detail: { ...entry.detail, outcome: "pending" } },
    correlationId,
  );
  let result = await client.from("audit_log").insert(current).select("id").single();
  if (isPreProvenanceSchema(result.error)) {
    result = await client.from("audit_log").insert(legacy).select("id").single();
  }
  const parsed = z.object({ id: z.string() }).safeParse(result.data);
  if (result.error !== null || !parsed.success) {
    throw new Error(
      `External audit start failed: ${result.error !== null ? result.error.code : "missing_row"}`,
    );
  }
  return { id: parsed.data.id, actorEmail: entry.actorEmail, correlationId };
}

/**
 * Records how an outside change ended, as an `audit.external_outcome` row whose entity is the
 * row the change began under. It shares that row's actor and correlation id.
 */
export async function finishExternalAudit(
  audit: Readonly<ExternalAudit>,
  outcome: "succeeded" | "failed" | "unconfirmed",
  detail: JsonObject = {},
  client: ServiceClient = serviceClient(),
): Promise<void> {
  await insertAuditRow(
    {
      actorEmail: audit.actorEmail,
      action: AUDIT_ACTIONS.AUDIT_EXTERNAL_OUTCOME,
      entity: "audit_log",
      entityId: audit.id,
      detail: { ...detail, outcome },
    },
    audit.correlationId,
    "External audit finish failed",
    client,
  );
}
