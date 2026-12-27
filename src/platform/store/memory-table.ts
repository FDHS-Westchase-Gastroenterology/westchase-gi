import type { Item, ItemTable, Key } from "./table";

const nameOf = (key: Key) => JSON.stringify(Object.entries(key));

/**
 * A table in this process, for tests and local development. Every operation finishes in one turn
 * of the event loop, so each is as atomic as DynamoDB's.
 */
export function memoryTable(): ItemTable {
  const items = new Map<string, Item>();
  const partitions = new Map<string, string>();
  const put = (key: Key, item: Item) => {
    items.set(nameOf(key), { ...item, ...key });
    partitions.set(nameOf(key), Object.values(key)[0]);
  };
  return {
    get: async (key) => Promise.resolve(items.get(nameOf(key)) ?? null),
    create: async (key, item) => {
      if (items.has(nameOf(key))) return Promise.resolve(false);
      put(key, item);
      return Promise.resolve(true);
    },
    replace: async (key, item, version) => {
      if (items.get(nameOf(key))?.version !== version) return Promise.resolve(false);
      put(key, item);
      return Promise.resolve(true);
    },
    remove: async (key) => {
      items.delete(nameOf(key));
      return Promise.resolve();
    },
    consume: async (key, nowSeconds) => {
      const item = items.get(nameOf(key));
      const live = item !== undefined && Number(item.expiresAt) > nowSeconds;
      if (!live || item.consumedAt !== undefined) return Promise.resolve(null);
      put(key, { ...item, consumedAt: nowSeconds });
      return Promise.resolve(item);
    },
    add: async (key, amount, initial) => {
      const item = items.get(nameOf(key)) ?? initial;
      const count = Number(item.count ?? 0) + amount;
      put(key, { ...item, count });
      return Promise.resolve(count);
    },
    list: async (prefix) =>
      Promise.resolve(
        [...items].flatMap(([name, item]) =>
          partitions.get(name)?.startsWith(prefix) === true ? [item] : [],
        ),
      ),
  };
}
