import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { z } from "zod";

import { readActivity } from "@/domains/activity/server/activity";
import { openDatabase } from "@/platform/database/client";
import type { Database } from "@/platform/database/client";

import { databaseTarget } from "./target";

const { postgresUrl } = databaseTarget(process.env);

void describe("readActivity against the database", () => {
  let db: Database;
  let staffId: string | null = null;

  before(async () => {
    db = openDatabase(postgresUrl, undefined);
    const rows = await db.transaction(async (sql) =>
      sql.unsafe(
        "select user_id::text as id from public.staff_profiles where active and onboarded_at is not null limit 1",
      ),
    );
    staffId =
      z
        .array(z.object({ id: z.string() }))
        .parse(rows)
        .at(0)?.id ?? null;
  });

  after(async () => {
    await db.close();
  });

  void it("passes the database's refusal of an unknown actor through", async () => {
    assert.deepEqual(await readActivity(db, randomUUID(), {}, null), {
      ok: false,
      code: "unauthorized",
    });
  });

  void it("reports a database error as unavailable", async () => {
    assert.deepEqual(await readActivity(db, "not-a-uuid", {}, null), {
      ok: false,
      code: "unavailable",
    });
  });

  void it("reads a page for an onboarded staff member", async (t) => {
    if (staffId === null) {
      t.skip("no onboarded staff member to read as");
      return;
    }
    const page = await readActivity(db, staffId, { categories: ["requests"] }, null, 2);
    assert.equal(page.ok, true);
  });
});
