import "server-only";

import { requiredSetting } from "@/platform/medplum/settings";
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
  const endpoint = process.env.WGI_DYNAMODB_ENDPOINT;
  const made = dynamoTable(
    dynamoClient(endpoint === "" ? undefined : endpoint),
    requiredSetting(TABLES[name].setting),
    TABLES[name].partition,
  );
  connected.set(name, made);
  return made;
}
