/* What the app needs from its own key-value tables, small enough that the in-memory stand-in and
   DynamoDB pass the same contract (test/unit/store/table-contract.ts). None of these tables holds
   clinical data. */

export type Item = Readonly<Partial<Record<string, number | string>>>;

/** The key of one item: the partition key, and the sort key where the table has one. */
export type Key = Readonly<Record<string, string>>;

export interface ItemTable {
  /** The latest committed item, expired or not: DynamoDB removes expired items days later. */
  readonly get: (key: Key) => Promise<Item | null>;
  /** Writes an item where none is; false, and no change, when there is one. */
  readonly create: (key: Key, item: Item) => Promise<boolean>;
  /** Replaces an item only while its `version` is still the given one; false otherwise. */
  readonly replace: (key: Key, item: Item, version: number) => Promise<boolean>;
  readonly remove: (key: Key) => Promise<void>;
  /** Marks an unexpired, unmarked item with `consumedAt` and returns it as it was before; null
   * when there was nothing left to take. Of two callers, one gets the item. */
  readonly consume: (key: Key, nowSeconds: number) => Promise<Item | null>;
  /** Adds to the `count` of an item, creating it with these other values, and returns the sum. */
  readonly add: (key: Key, amount: number, initial: Item) => Promise<number>;
  /** Every item whose partition key starts with a prefix. Only for tables that stay small. */
  readonly list: (prefix: string) => Promise<readonly Item[]>;
}

/** The store gave no usable answer. Never an empty one, and never a permission. */
export class StoreUnavailable extends Error {
  override readonly name = "StoreUnavailable";

  constructor() {
    super("The application store did not answer");
  }
}

export const secondsAt = (time: Date | number) => Math.floor(Number(time) / 1000);

/** An item that is past its time is gone, whether or not the table has removed it yet. */
export const isLive = (item: Item | null, nowSeconds: number): item is Item =>
  item !== null && typeof item.expiresAt === "number" && item.expiresAt > nowSeconds;
