import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { z } from "zod";

import { openDatabase } from "@/platform/database/client";
import type { Database } from "@/platform/database/client";

import { databaseTarget } from "./target";

/* Deleting a request cascades, and PostgreSQL then looks up every row that points at each deleted
   one. PostgreSQL does not index a foreign key by itself, and a lookup without an index reads the
   whole table once per deleted row. Read-only: this asks the catalog, it deletes nothing. */
const { postgresUrl } = databaseTarget(process.env);

const lookupsSchema = z.array(z.object({ name: z.string(), indexed: z.boolean() }));

void describe("deleting a request", () => {
  let db: Database;

  before(() => {
    db = openDatabase(postgresUrl, undefined);
  });

  after(async () => {
    await db.close();
  });

  void it("finds every row that points at a deleted one through an index", async () => {
    const lookups = lookupsSchema.parse(
      await db.transaction(async (sql) =>
        sql.unsafe(`
          with recursive deleted(relation) as (
            select 'public.requests'::regclass::oid
            union
            select fk.conrelid
            from pg_constraint fk
            join deleted on fk.confrelid = deleted.relation
            where fk.contype = 'f' and fk.confdeltype = 'c'
          )
          select fk.conname::text as name,
                 exists (
                   select 1
                   from pg_index i
                   where i.indrelid = fk.conrelid
                     and i.indisvalid
                     and (i.indkey::int2[])[0:cardinality(fk.conkey) - 1] @> fk.conkey
                     and (i.indpred is null
                       or pg_get_expr(i.indpred, i.indrelid) in (
                         select format('(%I IS NOT NULL)', a.attname)
                         from pg_attribute a
                         where a.attrelid = fk.conrelid and a.attnum = any (fk.conkey)))
                 ) as indexed
          from pg_constraint fk
          join deleted on fk.confrelid = deleted.relation
          where fk.contype = 'f'
          order by 1`),
      ),
    );

    assert.ok(
      lookups.some(({ name }) => name === "request_transitions_compensates_transition_id_fkey"),
    );
    assert.deepEqual(
      lookups.filter(({ indexed }) => !indexed).map(({ name }) => name),
      [],
    );
  });
});
