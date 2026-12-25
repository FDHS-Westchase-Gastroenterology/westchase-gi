import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";

import { readActivity } from "@/domains/activity/server/activity";
import { openDatabase } from "@/platform/database/client";

void describe("readActivity without a database", () => {
  void it("reports an unreachable database as unavailable", async () => {
    const db = openDatabase("postgresql://postgres@127.0.0.1:1/unused", undefined);
    try {
      assert.deepEqual(await readActivity(db, randomUUID(), {}, null), {
        ok: false,
        code: "unavailable",
      });
    } finally {
      await db.close();
    }
  });

  void it("refuses a limit outside 1 to 100 before reaching the database", async () => {
    const db = openDatabase("postgresql://postgres@127.0.0.1:1/unused", undefined);
    try {
      assert.deepEqual(await readActivity(db, randomUUID(), {}, null, 101), {
        ok: false,
        code: "invalid_command",
      });
    } finally {
      await db.close();
    }
  });
});
