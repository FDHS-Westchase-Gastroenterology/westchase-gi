import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";

import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import { checkedCall } from "@/platform/database/checked-call";

const actor = { id: randomUUID(), email: "staff@mock.com", role: "staff" } as const;
const day = { name: "portal_day_hours", input: z.iso.date(), reply: z.boolean() } as const;
const readDay = checkedCall({
  ...day,
  args: ({ id }, date) => ({ p_actor_id: id, p_date: date }),
});
checkedCall({
  ...day,
  // @ts-expect-error -- `portal_day_hours` takes no `p_dat`, and a misspelled name must not compile.
  args: ({ id }, date) => ({ p_actor_id: id, p_date: date, p_dat: date }),
});

void it("checks the input before the database is asked", async () => {
  const sent: string[] = [];
  const db = createClient("https://unit-test.example.test", "unit-test-service-role", {
    global: {
      fetch: async (_url, init) => {
        sent.push(z.string().parse(init?.body));
        return Promise.resolve(Response.json(true));
      },
    },
  });
  assert.deepEqual(await readDay(actor, "someday", db), { ok: false, code: "invalid_command" });
  assert.deepEqual(sent, []);
  assert.equal(await readDay(actor, "2026-09-16", db), true);
  assert.deepEqual(sent, [JSON.stringify({ p_actor_id: actor.id, p_date: "2026-09-16" })]);
});
