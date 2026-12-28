import { memoryTable } from "@/platform/store/memory-table";
import { StoreUnavailable } from "@/platform/store/table";
import type { ItemTable } from "@/platform/store/table";

/* The app's own tables, which live in memory during a test (platform/store/stores.ts). */

type Name = "confirmations" | "rateLimits" | "sessions" | "telemetry";

const holder: typeof globalThis & { wgiLocalTables?: Map<Name, ItemTable> } = globalThis;

/** Empty tables that work. */
export function resetTables(): void {
  holder.wgiLocalTables = new Map(
    (["confirmations", "rateLimits", "sessions", "telemetry"] as const).map((name) => [
      name,
      memoryTable(),
    ]),
  );
}

const refuse = async (): Promise<never> => Promise.reject(new StoreUnavailable());

/** A table that answers nothing. */
export const SILENT: ItemTable = {
  get: refuse,
  create: refuse,
  replace: refuse,
  remove: refuse,
  consume: refuse,
  add: refuse,
  list: refuse,
};

/** Silences one of the app's tables, until `resetTables`. */
export function silence(name: Name): () => void {
  const working = holder.wgiLocalTables?.get(name);
  holder.wgiLocalTables?.set(name, SILENT);
  return () => {
    if (working !== undefined) holder.wgiLocalTables?.set(name, working);
  };
}
