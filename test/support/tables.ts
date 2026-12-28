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

const silent = async (): Promise<never> => Promise.reject(new StoreUnavailable());

/** A table that answers nothing, until `resetTables`. */
export function silence(name: Name): () => void {
  const working = holder.wgiLocalTables?.get(name);
  holder.wgiLocalTables?.set(name, {
    get: silent,
    create: silent,
    replace: silent,
    remove: silent,
    consume: silent,
    add: silent,
    list: silent,
  });
  return () => {
    if (working !== undefined) holder.wgiLocalTables?.set(name, working);
  };
}
