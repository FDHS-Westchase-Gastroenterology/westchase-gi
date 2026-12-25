import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import { fetchAttentiveOpenRows } from "@/app/admin/(portal)/requests/_queue/queue";
import { requestWorklistInputSchema } from "@/lib/portal/requests/worklist/contracts";

const ACTOR = "00000000-0000-4000-8000-000000000001";
const bodySchema = z.object({ p_filter: z.object({ offset: z.number(), limit: z.number() }) });

type Page = z.output<typeof bodySchema>["p_filter"];

const requestId = (index: number) => `00000000-0000-4000-9000-${String(index).padStart(12, "0")}`;

/** A database holding `open` new requests that refuses a page over `maxLimit`, as the real one does. */
function worklistDatabase(open: number, maxLimit: number, failAtCall = 0) {
  const pages: Page[] = [];
  const answer = (page: Page) => {
    if (page.limit > maxLimit) return { ok: false, code: "invalid_query" };
    const end = Math.min(page.offset + page.limit, open);
    return {
      ok: true,
      total: open,
      counts: { new: open, contacted: 0, scheduled: 0, closed: 0 },
      items: Array.from({ length: Math.max(end - page.offset, 0) }, (_, index) => ({
        id: requestId(page.offset + index),
        name: "Fictional Patient",
        phone: "8135550100",
        location: "tampa",
        preferred_time: "any",
        locale: "en",
        status: "new",
        created_at: "2026-12-01T15:00:00+00:00",
        follow_up_at: null,
        legacy_review_required: false,
        version: 1,
        last_activity_at: null,
        last_activity_by: null,
        bucket: "new",
        patient_id: null,
      })),
      nextOffset: end < open ? end : null,
      neighbors: { prevId: null, nextId: null, position: null },
    };
  };
  const db = createClient("https://database.example.test", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (_url, init) => {
        const page = bodySchema.parse(JSON.parse(z.string().parse(init?.body))).p_filter;
        pages.push(page);
        const failed = pages.length === failAtCall;
        return Promise.resolve(
          Response.json(failed ? {} : answer(page), { status: failed ? 503 : 200 }),
        );
      },
    },
  });
  return { db, pages };
}

async function readIds(db: Parameters<typeof fetchAttentiveOpenRows>[0]): Promise<string[]> {
  return (await fetchAttentiveOpenRows(db, { actorId: ACTOR })).map((row) => row.id);
}

const expectedIds = (count: number) =>
  Array.from({ length: count }, (_, index) => requestId(index));

void describe("Home's open set", () => {
  void it("reads every open request in one call", async () => {
    const { db, pages } = worklistDatabase(1234, 5000);
    assert.deepEqual(await readIds(db), expectedIds(1234));
    assert.deepEqual(
      pages.map(({ offset, limit }) => [offset, limit]),
      [[0, 5000]],
    );
  });

  void it("keeps reading past one page, so no open request is left out", async () => {
    const { db, pages } = worklistDatabase(5001, 5000);
    assert.deepEqual(await readIds(db), expectedIds(5001));
    assert.equal(pages.length, 2);
  });

  void it("falls back to 200-row pages while the database still refuses a larger one", async () => {
    const { db, pages } = worklistDatabase(450, 200);
    assert.deepEqual(await readIds(db), expectedIds(450));
    assert.deepEqual(
      pages.map(({ offset, limit }) => [offset, limit]),
      [
        [0, 5000],
        [0, 200],
        [200, 200],
        [400, 200],
      ],
    );
  });

  void it("fails instead of returning a partial list", async () => {
    await assert.rejects(readIds(worklistDatabase(10, 5000, 1).db), /unavailable/u);
    await assert.rejects(readIds(worklistDatabase(5001, 5000, 2).db), /unavailable/u);
    await assert.rejects(readIds(worklistDatabase(450, 200, 3).db), /unavailable/u);
    await assert.rejects(readIds(worklistDatabase(10, 0).db), /invalid_query/u);
  });

  void it("leaves the staff API's page limit at 200", () => {
    const accepts = (limit: number) =>
      requestWorklistInputSchema.safeParse({ action: "page", limit }).success;
    assert.deepEqual([accepts(200), accepts(201)], [true, false]);
  });
});
