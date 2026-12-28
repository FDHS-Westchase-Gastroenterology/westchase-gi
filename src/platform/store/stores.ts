import "server-only";

import { requiredSetting, standInFor } from "@/platform/medplum/settings";
import { localFixturesEnabled } from "@/platform/session/dev-sign-in";

import { dynamoClient, dynamoTable } from "./dynamo-table";
import { memoryTable } from "./memory-table";
import type { ItemTable } from "./table";

/* The four tables this app owns, outside Medplum's clinical store and its cache. AWS.md, Step 4.3,
   names their keys; an environment passes their names. */

const TABLES = {
  sessions: { setting: "WGI_SESSIONS_TABLE", partition: "sessionId" },
  rateLimits: { setting: "WGI_RATE_LIMITS_TABLE", partition: "bucketKey" },
  confirmations: { setting: "WGI_CONFIRMATIONS_TABLE", partition: "tokenHash" },
  telemetry: { setting: "WGI_TELEMETRY_TABLE", partition: "dayBucket" },
} as const;

type TableName = keyof typeof TABLES;

/* Next.js loads a route's code more than once in development, and each copy must see the same
   tables, so the local ones live on the process and not in this module. */
type LocalTables = Map<TableName, ItemTable>;
const holder: typeof globalThis & { wgiLocalTables?: LocalTables } = globalThis;

const connected = new Map<TableName, ItemTable>();

export function table(name: TableName): ItemTable {
  if (localFixturesEnabled()) {
    const local = (holder.wgiLocalTables ??= new Map<TableName, ItemTable>());
    const known = local.get(name) ?? memoryTable();
    local.set(name, known);
    return known;
  }
  const known = connected.get(name);
  if (known !== undefined) return known;
  const made = dynamoTable(
    dynamoClient(standInFor("WGI_DYNAMODB_ENDPOINT") ?? undefined),
    requiredSetting(TABLES[name].setting),
    TABLES[name].partition,
  );
  connected.set(name, made);
  return made;
}

/** Looks for an item in each table that none of them has, to learn whether they answer. */
export async function askTables(): Promise<void> {
  const nothing = "readiness";
  await Promise.all([
    table("sessions").get({ sessionId: nothing }),
    table("rateLimits").get({ bucketKey: nothing }),
    table("confirmations").get({ tokenHash: nothing }),
    table("telemetry").get({ dayBucket: nothing, metricKey: nothing }),
  ]);
}
