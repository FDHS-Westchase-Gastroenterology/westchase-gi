import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ItemTable } from "@/platform/store/table";

/* What every item table promises. The in-memory table runs this in the unit tests and DynamoDB in
   the integration workflow, so a test that uses the first says something about the second. */

let next = 0;
/** A key of its own for every test, because the table outlives it. */
const newKey = () => {
  next += 1;
  return { id: `contract#${process.pid}-${next}` };
};

export function describeTable(name: string, make: () => ItemTable): void {
  void describe(`${name} keeps its promises`, () => {
    const table = make();

    void it("creates an item once", async () => {
      const key = newKey();
      assert.equal(await table.get(key), null);
      assert.equal(await table.create(key, { version: 1, who: "first" }), true);
      assert.equal(await table.create(key, { version: 1, who: "second" }), false);
      assert.deepEqual(await table.get(key), { ...key, version: 1, who: "first" });
    });

    void it("replaces only the version it was shown", async () => {
      const key = newKey();
      await table.create(key, { version: 1, who: "first", extra: "gone" });
      assert.equal(await table.replace(key, { version: 2, who: "late" }, 7), false);
      assert.equal(await table.replace(key, { version: 2, who: "second" }, 1), true);
      assert.deepEqual(await table.get(key), { ...key, version: 2, who: "second" });
      assert.equal(await table.replace(newKey(), { version: 2 }, 1), false);
    });

    void it("lets one of two callers consume an item, and nobody an expired one", async () => {
      const key = newKey();
      await table.create(key, { expiresAt: 2000 });
      const taken = await Promise.all([table.consume(key, 1000), table.consume(key, 1000)]);
      assert.deepEqual(taken.filter((item) => item !== null).length, 1);
      const late = newKey();
      await table.create(late, { expiresAt: 1000 });
      assert.equal(await table.consume(late, 1000), null);
      assert.equal(await table.consume(newKey(), 1000), null);
    });

    void it("counts every one of many callers", async () => {
      const key = newKey();
      const counts = await Promise.all(
        Array.from({ length: 12 }, async () => table.add(key, 1, { expiresAt: 5000 })),
      );
      assert.deepEqual(
        counts.toSorted((a, b) => a - b),
        Array.from({ length: 12 }, (_, index) => index + 1),
      );
      assert.deepEqual(await table.get(key), { ...key, count: 12, expiresAt: 5000 });
    });

    void it("removes an item and lists the rest by prefix", async () => {
      const kept = newKey();
      const removed = newKey();
      await table.create(kept, { who: "kept" });
      await table.create(removed, { who: "removed" });
      await table.remove(removed);
      await table.remove(removed);
      const listed = await table.list(`contract#${process.pid}-`);
      assert.ok(listed.some((item) => item.id === kept.id));
      assert.ok(listed.every((item) => item.id !== removed.id));
      assert.deepEqual(await table.list("another#"), []);
    });
  });
}
