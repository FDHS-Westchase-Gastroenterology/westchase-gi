import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";

import { readActivity } from "@/domains/activity/server/activity";
import { openDatabase } from "@/platform/database/client";
import type { Actor } from "@/platform/session/auth";

const ACTOR: Actor = { id: randomUUID(), email: "staff@mock.com", role: "staff" };

void describe("readActivity without a database", () => {
  void it("reports an unreachable database as unavailable", async () => {
    const db = openDatabase("postgresql://postgres@127.0.0.1:1/unused", undefined);
    try {
      assert.deepEqual(await readActivity(ACTOR, { filters: {}, cursor: null }, db), {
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
      assert.deepEqual(await readActivity(ACTOR, { filters: {}, cursor: null, limit: 101 }, db), {
        ok: false,
        code: "invalid_command",
      });
    } finally {
      await db.close();
    }
  });
});
