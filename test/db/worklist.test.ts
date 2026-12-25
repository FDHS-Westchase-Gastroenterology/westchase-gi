import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import { REQUEST_TIMES } from "@/domains/requests/contract/intake";
import { ATTENTION_BUCKETS } from "@/domains/requests/contract/queue-attention-contracts";
import { REQUEST_STATUSES } from "@/domains/requests/contract/workflow";
import { orderQueueRows } from "@/domains/requests/server/queue-attention";
import { openDatabase } from "@/platform/database/client";
import type { Database } from "@/platform/database/client";

import { databaseTarget } from "./target";

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.iso.datetime({ offset: true });
const requestWorklistDatabaseSchema = z.union([
  z.object({
    ok: z.literal(true),
    total: count,
    counts: z.object({ new: count, contacted: count, scheduled: count, closed: count }),
    items: z.array(
      z
        .object({
          id: z.uuid(),
          name: z.string(),
          phone: z.string(),
          location: z.enum(REQUEST_LOCATIONS),
          preferred_time: z.enum(REQUEST_TIMES),
          locale: z.string(),
          status: z.enum(REQUEST_STATUSES),
          created_at: timestamp,
          follow_up_at: timestamp.nullable(),
          legacy_review_required: z.boolean(),
          version: count.positive(),
          bucket: z.enum(ATTENTION_BUCKETS),
          last_activity_at: timestamp.nullable(),
          last_activity_by: z.string().nullable(),
          patient_id: z.uuid().nullable().default(null),
        })
        .transform(({ last_activity_at, last_activity_by, patient_id, ...row }) => ({
          ...row,
          lastActivityAt: last_activity_at,
          lastActivityBy: last_activity_by,
          patientId: patient_id,
        })),
    ),
    nextOffset: count.nullable(),
    neighbors: z.object({
      prevId: z.uuid().nullable(),
      nextId: z.uuid().nullable(),
      position: count.positive().nullable(),
    }),
  }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["invalid_query", "unauthorized", "forbidden", "unavailable"]),
  }),
]);

const { postgresUrl } = databaseTarget(process.env);

const storedSchema = z.array(
  z.object({
    id: z.string(),
    status: z.enum(REQUEST_STATUSES),
    created_at: z.string(),
    follow_up_at: z.string().nullable(),
    activity_at: z.string().nullable(),
    activity_by: z.string().nullable(),
  }),
);

/* A weekday, a Monday, a Sunday, and both sides of each 2026 clock change in New York. */
const CLOCKS = [
  "2026-12-24T21:00:00Z",
  "2026-12-28T05:00:00Z",
  "2026-12-27T17:00:00Z",
  "2026-03-08T06:30:00Z",
  "2026-03-08T07:30:00Z",
  "2026-03-09T12:00:01Z",
  "2026-11-01T05:30:00Z",
  "2026-11-01T06:30:00Z",
  "2026-11-02T13:00:00Z",
];
const OPEN = `'{"statuses":["new","contacted","scheduled"]}'::jsonb`;

void describe("portal_read_request_worklist against the database", () => {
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

  /** One statement, so every value it selects comes from the same snapshot. */
  async function select(columns: string, clocks: readonly string[] = CLOCKS) {
    return db.transaction(async (sql) => sql.unsafe(`select ${columns}`, [staffId, clocks]));
  }
  const read = (filter: string) => `public.portal_read_request_worklist($1::uuid, ${filter})`;

  void it("places, orders and counts requests as the queue rules do", async (t) => {
    if (staffId === null) {
      t.skip("no onboarded staff member to read as");
      return;
    }
    const [{ stored, pages }] = z
      .tuple([z.object({ stored: storedSchema, pages: z.array(requestWorklistDatabaseSchema) })])
      .parse(
        await select(`
          (select coalesce(jsonb_agg(jsonb_build_object('id', r.id,
              'status', case when r.status = 'booked' then 'scheduled' else r.status end,
              'created_at', r.created_at, 'follow_up_at', r.follow_up_at,
              'activity_at', (select a.at from public.audit_log a
                where a.entity = 'requests' and a.entity_id = r.id
                order by a.at desc, a.id desc limit 1),
              'activity_by', (select a.actor_email from public.audit_log a
                where a.entity = 'requests' and a.entity_id = r.id and a.actor_email <> ''
                order by a.at desc, a.id desc limit 1)) order by r.id), '[]')
            from public.requests r where r.status <> 'closed') as stored,
          (select jsonb_agg(${read(`${OPEN} || jsonb_build_object('limit', 5000, 'now', c.now)`)}
              order by c.position)
            from unnest($2::text[]) with ordinality c(now, position)) as pages`),
      );
    const activity = new Map(
      stored.flatMap((row) => (row.activity_at === null ? [] : [[row.id, row.activity_at]])),
    );
    const actors = new Map(stored.map((row) => [row.id, row.activity_by]));
    assert.equal(pages.length, CLOCKS.length);
    for (const [index, page] of pages.entries()) {
      assert.ok(page.ok);
      // Rows with equal sort times keep their id order, the function's tie breaker.
      assert.deepEqual(
        page.items.map((row) => [row.id, row.bucket, row.lastActivityAt, row.lastActivityBy]),
        orderQueueRows(stored, activity, new Date(CLOCKS[index]))
          .slice(0, 5000)
          .map((row) => [row.id, row.bucket, row.lastActivityAt, actors.get(row.id)]),
        CLOCKS[index],
      );
      assert.equal(page.total, stored.length);
      for (const status of ["new", "contacted", "scheduled"] as const) {
        assert.equal(page.counts[status], stored.filter((row) => row.status === status).length);
      }
    }
  });

  void it("joins small pages and neighbors into the same order as one large page", async (t) => {
    if (staffId === null) {
      t.skip("no onboarded staff member to read as");
      return;
    }
    const outcomes = z.array(requestWorklistDatabaseSchema);
    const [{ whole, pages, neighbors }] = z
      .tuple([z.object({ whole: outcomes, pages: outcomes, neighbors: outcomes })])
      .parse(
        await select(
          `
          (select jsonb_agg(${read(`${OPEN} || jsonb_build_object('limit', 21, 'now', c.now)`)})
            from unnest($2::text[]) c(now)) as whole,
          (select jsonb_agg(${read(`${OPEN} || jsonb_build_object('limit', 7, 'offset', o.first, 'now', c.now)`)}
              order by o.first)
            from unnest($2::text[]) c(now), generate_series(0, 14, 7) o(first)) as pages,
          (select coalesce(jsonb_agg(${read(`${OPEN} || jsonb_build_object('neighborId', i.item -> 'id', 'now', c.now)`)}
              order by i.position), '[]')
            from unnest($2::text[]) c(now),
              jsonb_array_elements(${read(`${OPEN} || jsonb_build_object('limit', 21, 'now', c.now)`)} -> 'items')
                with ordinality i(item, position)) as neighbors`,
          CLOCKS.slice(0, 1),
        ),
      );
    const idsOf = (reads: z.output<typeof outcomes>) =>
      reads.flatMap((page) => (page.ok ? page.items.map((row) => row.id) : []));
    const ids = idsOf(whole);
    assert.deepEqual(idsOf(pages), ids);
    assert.equal(neighbors.length, ids.length);
    for (const [index, page] of neighbors.slice(0, 20).entries()) {
      assert.ok(page.ok);
      assert.deepEqual(page.neighbors, {
        prevId: ids[index - 1] ?? null,
        nextId: ids[index + 1] ?? null,
        position: index + 1,
      });
    }
  });

  void it("refuses a page over 5,000 rows", async (t) => {
    if (staffId === null) {
      t.skip("no onboarded staff member to read as");
      return;
    }
    assert.deepEqual(
      [...(await select(`${read(`'{"limit":5001}'`)} as page, $2::text[] as clocks`))],
      [{ page: { ok: false, code: "invalid_query" }, clocks: CLOCKS }],
    );
  });
});
