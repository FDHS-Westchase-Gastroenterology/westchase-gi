import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { z } from "zod";

import { AUDIT_ACTIONS, RELEASE_AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { readActivity } from "@/domains/activity/server/activity";
import { openDatabase } from "@/platform/database/client";
import type { Database } from "@/platform/database/client";
import type { Actor } from "@/platform/session/auth";

import { databaseTarget } from "./target";

const { postgresUrl } = databaseTarget(process.env);

type Sql = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Every row the log has, as an admin sees it. */
const WHOLE_LOG = "public.portal_activity_entries";

const ACTIVE_ADMIN = `(select user_id from public.staff_profiles
  where active and onboarded_at is not null and role = 'admin' limit 1)`;

/**
 * Audit actions the log leaves out on purpose; the Technical record shows them. An action that is
 * neither here nor in `portal_activity_entries` fails the test below. Decide which it belongs to.
 */
const TECHNICAL_ACTIONS: readonly string[] = [
  AUDIT_ACTIONS.AUDIT_EXTERNAL_OUTCOME,
  AUDIT_ACTIONS.RECIPIENTS_TEST_SEND,
  ...Object.values(RELEASE_AUDIT_ACTIONS),
];

/** The request command the log has always left out. */
const HIDDEN_REQUEST_COMMANDS = ["record_contact_and_close"];

/** Appointment commands, by the action the log shows them as. */
const APPOINTMENT_COMMANDS = {
  book: "booked",
  cancel: "cancelled",
  check_in: "checked_in",
  complete: "completed",
  no_show: "no_show",
  reschedule: "moved",
};

/**
 * Commands that change the schedule's setup, so on an appointment the log leaves them out on
 * purpose. A command the database accepts that is in neither list fails the test below: give it a
 * word in `portal_activity_entries`, or name it here.
 */
const SCHEDULE_COMMANDS = [
  "add_location_closure",
  "add_provider",
  "add_time_off",
  "delete_appointment_type",
  "remove_location_closure",
  "remove_time_off",
  "reorder_appointment_types",
  "restore_location",
  "restore_provider",
  "retire_location",
  "retire_provider",
  "save_appointment_type",
  "save_location",
  "save_location_details",
  "save_provider",
  "set_appointment_type_active",
  "set_booking_interval",
  "set_provider_day_hours",
  "set_provider_profile",
  "set_provider_types",
  "set_provider_weekly_hours",
];

class RolledBack extends Error {}

const textList = z.array(z.string());

/** The commands a table's check constraint accepts. */
async function acceptedCommands(sql: Sql, table: string): Promise<string[]> {
  const rows = await sql.unsafe(
    `select m[1] as command from pg_catalog.pg_constraint c,
       regexp_matches(pg_catalog.pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
     where c.conrelid = $1::regclass and c.conname = $2`,
    [`public.${table}`, `${table}_command_check`],
  );
  return z
    .array(z.object({ command: z.string() }))
    .min(1)
    .parse(rows)
    .map((row) => row.command)
    .sort();
}

/**
 * Rows the demo data may lack: sign-ins microseconds apart, two of them tied; a visit moved from one
 * provider to another; and a note on a patient's request. Rolled back with the test.
 */
const AWKWARD_ROWS = `
  with latest as (select max(at) + interval '1 day' as at from public.audit_log),
  sign_ins as (
    insert into public.audit_log (actor_email, action, entity, detail, at)
    select 'probe@mock.com', 'auth.sign_in', 'probe', '{}',
      date_trunc('second', latest.at) + n * interval '1 microsecond'
    from latest, unnest(array[7001, 7002, 7002, 7003]) n
  ), moved as (
    insert into public.scheduling_changes (entity, entity_id, appointment_id, version, command,
      before_record, after_record, actor_id, actor_email)
    select 'appointment', a.id, a.id, 9007199254740991, 'reschedule',
      jsonb_build_object('provider_id', p.ids[1]), jsonb_build_object('provider_id', p.ids[2]),
      gen_random_uuid(), 'probe@mock.com'
    from (select id from public.appointments limit 1) a,
      (select array_agg(id order by id) as ids from public.scheduling_providers) p
    where cardinality(p.ids) > 1
  )
  insert into public.audit_log (actor_email, action, entity, entity_id, detail)
  select 'probe@mock.com', 'request.note', 'requests', request_id, '{}' from public.patient_request_links
  order by request_id limit 1`;

/* One statement, so one snapshot: a row someone adds meanwhile cannot make the two sides differ. */
const FILTERS_AGAINST_WHOLE_LOG = `
  with whole as materialized (
    select * from ${WHOLE_LOG}
  ), busiest as (
    select coalesce(prior_provider_id, provider_id) as provider_id from whole
    where provider_id is not null
    group by 1 order by count(prior_provider_id) desc, count(*) desc, 1 limit 1
  ), middle as (
    select (percentile_disc(0.5) within group (order by occurred_at)
      at time zone 'America/New_York')::date as day from whole
  ), named as (
    select w.patient_id, p.name from whole w join public.patients p on p.id = w.patient_id
    group by 1, 2 having count(*) <= 100
    order by count(distinct w.source) desc, count(*) desc, 1 limit 1
  ), tied as (
    select distinct on (source) source, occurred_at, id from (
      select source, occurred_at, id, lead(id) over (partition by source, occurred_at order by id desc) as twin
      from whole
    ) t where twin is not null order by source, occurred_at desc, id desc
  ), filters as (
    select v.* from (
      select 'nothing' as name, null::text[] as categories, null::text[] as actions, null::uuid as provider,
        null::date as since, null::date as until, null::timestamptz as before_at, null::uuid as before_id
      union all select c, array[c], null, null, null, null, null, null
        from unnest(array['appointments', 'requests', 'schedule', 'sign_ins', 'settings']) c
      union all select a, null, array[a], null, null, null, null, null
        from unnest(array['booked', 'moved', 'cancelled', 'checked_in', 'no_show', 'completed']) a
      union all select 'provider', null, null, provider_id, null, null, null, null from busiest
      union all select 'since', null, null, null, day, null, null, null from middle
      union all select 'until', null, null, null, null, day, null, null from middle
      union all select 'after a tied ' || source || ' row', null, null, null, null, null, occurred_at, id
        from tied
      union all select 'all at once', array['appointments'], array['booked'], provider_id, day, null, null, null
        from busiest, middle
    ) v
  ), matching as (
    select f.name, w.source || w.id as row, w.occurred_at, w.id, f.before_at is null as counted,
      row_number() over (partition by f.name order by w.occurred_at desc, w.id desc) as n
    from filters f join whole w
      on (f.categories is null or w.category = any (f.categories))
      and (f.actions is null or w.category <> 'appointments' or w.appointment_action = any (f.actions))
      and (f.provider is null or f.provider in (w.provider_id, w.prior_provider_id))
      and (f.since is null or w.occurred_at >= f.since::timestamp at time zone 'America/New_York')
      and (f.until is null or w.occurred_at < (f.until + 1)::timestamp at time zone 'America/New_York')
      and (f.before_at is null or (w.occurred_at, w.id) < (f.before_at, f.before_id))
  )
  select f.name,
    (select coalesce(json_agg((r.value ->> 'source') || (r.value ->> 'id') order by r.ordinality), '[]')
      from jsonb_array_elements(p.page -> 'rows') with ordinality r) as got,
    (select coalesce(json_agg(m.row order by m.n), '[]') from matching m
      where m.name = f.name and m.n <= 100) as expected,
    (p.page -> 'counts' ->> 'hidden')::integer as hidden,
    case when f.before_at is null then (select count(*) from whole)::integer
      - (select count(*) from matching m where m.name = f.name)::integer end as expected_hidden
  from filters f, lateral (select public.portal_read_activity(${ACTIVE_ADMIN}, f.categories, f.actions,
    f.provider, f.since, f.until, null, f.before_at, f.before_id, 100) as page) p
  union all
  /* A search for someone's full name finds every row about them, whoever else it finds. */
  select 'search', (select coalesce(json_agg(w.source || w.id order by w.occurred_at desc, w.id desc), '[]')
      from whole w where w.patient_id = named.patient_id and (w.source || w.id) in (
        select (r ->> 'source') || (r ->> 'id') from jsonb_array_elements(p.page -> 'rows') r)),
    (select json_agg(w.source || w.id order by w.occurred_at desc, w.id desc) from whole w
      where w.patient_id = named.patient_id), 0, 0
  from named, lateral (select public.portal_read_activity(${ACTIVE_ADMIN}, p_query := named.name,
    p_limit := 100) as page) p`;

/** The database decides from the id alone; the rest is what a session would carry. */
function actor(id: string): Actor {
  return { id, email: "staff@mock.com", role: "staff" };
}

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
    assert.deepEqual(await readActivity(actor(randomUUID()), { filters: {}, cursor: null }, db), {
      ok: false,
      code: "unauthorized",
    });
  });

  void it("reports a database error as unavailable", async () => {
    assert.deepEqual(await readActivity(actor("not-a-uuid"), { filters: {}, cursor: null }, db), {
      ok: false,
      code: "unavailable",
    });
  });

  void it("reads a page for an onboarded staff member", async (t) => {
    if (staffId === null) {
      t.skip("no onboarded staff member to read as");
      return;
    }
    const page = await readActivity(
      actor(staffId),
      { filters: { categories: ["requests"] }, cursor: null, limit: 2 },
      db,
    );
    assert.equal(page.ok, true);
  });

  void it("holds every sign-in, patient change and booking once", async () => {
    const [counts] = z
      .tuple([z.object({ shown: z.array(z.number()), stored: z.array(z.number()) })])
      .parse(
        await db.transaction(async (sql) =>
          sql.unsafe(`
            with whole as materialized (select * from ${WHOLE_LOG})
            select json_build_array(
                (select count(*) from whole where action = 'auth.sign_in'),
                (select count(*) from whole where source = 'patient'),
                (select count(*) from whole where source = 'scheduling' and action = 'book'),
                (select count(distinct (source, id)) from whole)) as shown,
              json_build_array(
                (select count(*) from public.audit_log where action = 'auth.sign_in'),
                (select count(*) from public.patient_revisions),
                (select count(*) from public.scheduling_changes
                  where command = 'book' and entity = 'appointment'),
                (select count(*) from whole)) as stored`),
        ),
      );
    assert.deepEqual(counts.shown, counts.stored);
  });

  /* Writes one change of every kind the database and the app know, looks, and rolls back. */
  void it("shows every kind of change, or names it as left out", async (t) => {
    const seen = {
      schedule: [""],
      scheduleAccepted: [""],
      actions: [""],
      requests: [""],
      visits: [""],
      tried: false,
    };
    const requestCommands: string[] = [];
    await assert.rejects(
      db.transaction(async (sql) => {
        const added = async (statement: string, values: string[]) =>
          z
            .array(z.object({ kind: z.string() }))
            .parse(await sql.unsafe(statement, [values]))
            .map((row) => row.kind)
            .sort();
        seen.scheduleAccepted = await acceptedCommands(sql, "scheduling_changes");
        requestCommands.push(...(await acceptedCommands(sql, "request_transitions")));
        await sql.unsafe(
          `insert into public.scheduling_changes (id, entity, entity_id, version, command, after_record,
             actor_id, actor_email)
           select md5('probe:' || c)::uuid, 'practice', md5('probe:' || c)::uuid, 1, c, '{}',
             gen_random_uuid(), 'probe@mock.com' from unnest($1::text[]) c`,
          [seen.scheduleAccepted],
        );
        seen.schedule = await added(
          `select e.action as kind from ${WHOLE_LOG} e join unnest($1::text[]) c
             on e.id = md5('probe:' || c)::uuid where e.category = 'schedule'`,
          seen.scheduleAccepted,
        );
        /* The same commands on an appointment, where each needs a word of its own. */
        const appointments = await sql.unsafe("select id from public.appointments limit 1");
        seen.tried = appointments.length > 0;
        if (seen.tried) {
          await sql.unsafe(
            `insert into public.scheduling_changes (id, entity, entity_id, appointment_id, version, command,
               after_record, compensates_change_id, actor_id, actor_email)
             select md5('visit:' || c)::uuid, 'appointment', a.id, a.id, 9007199254740991 - n, c, '{}',
               case when c = 'undo' then md5('visit:book')::uuid end, gen_random_uuid(), 'probe@mock.com'
             from unnest($1::text[]) with ordinality probe (c, n),
               (select id from public.appointments limit 1) a`,
            [seen.scheduleAccepted],
          );
          seen.visits = await added(
            `select c || ' as ' || e.appointment_action as kind from ${WHOLE_LOG} e
               join unnest($1::text[]) c on e.id = md5('visit:' || c)::uuid
             where e.category = 'appointments'`,
            seen.scheduleAccepted,
          );
        }
        await sql.unsafe(
          `insert into public.audit_log (id, actor_email, action, entity, detail)
           select md5('probe:' || a)::uuid, 'probe@mock.com', a, 'probe', '{}' from unnest($1::text[]) a`,
          [Object.values(AUDIT_ACTIONS)],
        );
        seen.actions = await added(
          `select e.action as kind from ${WHOLE_LOG} e join unnest($1::text[]) a
             on e.id = md5('probe:' || a)::uuid`,
          Object.values(AUDIT_ACTIONS),
        );
        await sql.unsafe(
          `insert into public.audit_log (id, actor_email, action, entity, detail)
           select md5('probe:' || c)::uuid, 'probe@mock.com', 'request.workflow_command', 'requests',
             jsonb_build_object('command', c) from unnest($1::text[]) c`,
          [requestCommands],
        );
        seen.requests = await added(
          `select c as kind from ${WHOLE_LOG} e join unnest($1::text[]) c
             on e.id = md5('probe:' || c)::uuid where e.category = 'requests'`,
          requestCommands,
        );
        throw new RolledBack("probe rows are never kept");
      }),
      (error) => error instanceof RolledBack,
    );
    const without = (all: readonly string[], left: readonly string[]) =>
      all.filter((value) => !left.includes(value)).sort();
    assert.deepEqual(seen.schedule, seen.scheduleAccepted);
    assert.deepEqual(seen.actions, without(Object.values(AUDIT_ACTIONS), TECHNICAL_ACTIONS));
    assert.deepEqual(seen.requests, without(requestCommands, HIDDEN_REQUEST_COMMANDS));
    const words = Object.entries({ ...APPOINTMENT_COMMANDS, undo: APPOINTMENT_COMMANDS.book });
    assert.deepEqual(
      without(seen.scheduleAccepted, SCHEDULE_COMMANDS),
      words.map(([c]) => c).sort(),
    );
    if (!seen.tried) {
      t.diagnostic("no appointment to write appointment commands on");
      return;
    }
    assert.deepEqual(seen.visits, words.map(([c, word]) => `${c} as ${word}`).sort());
  });

  /* Every stored change is in the log, or is one of the kinds left out by name. */
  void it("leaves out no stored change it does not name", async () => {
    const [row] = z.tuple([z.object({ missing: textList })]).parse(
      await db.transaction(async (sql) =>
        sql.unsafe(
          `with whole as materialized (select source, id, category, appointment_action from ${WHOLE_LOG})
           select coalesce(json_agg(distinct kind), '[]') as missing from (
             select 'schedule ' || c.command as kind from public.scheduling_changes c
               left join public.scheduling_changes k on c.command = 'undo' and k.id = c.compensates_change_id
               left join whole w on w.source = 'scheduling' and w.id = c.id
               where case when c.entity = 'appointment' then w.appointment_action is distinct from $1::text::jsonb ->> coalesce(k.command, c.command)
                 else w.category is distinct from 'schedule' end
             union all select 'patient ' || r.command from public.patient_revisions r
               left join whole w on w.source = 'patient' and w.id = r.id where w.id is null
             union all select 'audit ' || a.action from public.audit_log a
               left join whole w on w.source = 'audit' and w.id = a.id
               where w.id is null and (a.action = any ($2::text[])
                 or a.action = 'request.workflow_command' and a.detail ->> 'command' <> all ($3::text[]))
           ) lost`,
          [
            JSON.stringify(APPOINTMENT_COMMANDS),
            Object.values(AUDIT_ACTIONS).filter((action) => !TECHNICAL_ACTIONS.includes(action)),
            HIDDEN_REQUEST_COMMANDS,
          ],
        ),
      ),
    );
    assert.deepEqual(row.missing, []);
  });

  void it("filters to exactly the matching rows of the whole log, newest first", async (t) => {
    const read = new Array<object>();
    await assert.rejects(
      db.transaction(async (sql) => {
        const [admin] = await sql.unsafe(`select ${ACTIVE_ADMIN} is not null as found`);
        if (admin.found === true) {
          await sql.unsafe(AWKWARD_ROWS);
          read.push(...(await sql.unsafe(FILTERS_AGAINST_WHOLE_LOG)));
        }
        throw new RolledBack("probe rows are never kept");
      }),
      (error) => error instanceof RolledBack,
    );
    if (read.length === 0) {
      t.skip("no onboarded admin to read as");
      return;
    }
    const results = z
      .array(
        z.object({
          name: z.string(),
          got: textList,
          expected: textList,
          hidden: z.number().nullable(),
          expected_hidden: z.number().nullable(),
        }),
      )
      .parse(read);
    assert.ok(results.length >= 14);
    for (const { name, got, expected, hidden, expected_hidden } of results) {
      assert.deepEqual(got, expected, name);
      assert.equal(hidden, expected_hidden, `${name}, hidden`);
    }
  });

  void it("reads the same rows page by page as in one long page", async (t) => {
    if (staffId === null) {
      t.skip("no onboarded staff member to read as");
      return;
    }
    const pageSchema = z.object({
      ok: z.literal(true),
      rows: z.array(z.object({ source: z.string(), id: z.string() })),
      nextCursor: z.object({ occurredAt: z.string(), id: z.string() }).nullable(),
    });
    const { whole, paged } = await db.transaction(async (sql) => {
      /* The rpc suite holds staff_profiles for 8 seconds; wait it out, then keep the read lock. */
      await sql.unsafe(
        "select set_config('lock_timeout', '30s', true), set_config('statement_timeout', '30s', true)",
      );
      /* Sent as text, like the app's JSON: the driver rounds a timestamp argument to milliseconds. */
      const read = async (at: string, id: string, limit: number) => {
        const [row] = z
          .tuple([z.object({ page: pageSchema })])
          .parse(
            await sql.unsafe(
              "select public.portal_read_activity($1, p_before_at := $2::text::timestamptz, p_before_id := $3, p_limit := $4) as page",
              [staffId, at, id, limit],
            ),
          );
        return row.page;
      };
      /* Start from a fixed moment, so rows added meanwhile stay off both sides. */
      const [start] = z
        .tuple([z.object({ at: z.string() })])
        .parse(await sql.unsafe("select now()::text as at"));
      const top = "ffffffff-ffff-ffff-ffff-ffffffffffff";
      const long = await read(start.at, top, 100);
      const rows: z.infer<typeof pageSchema>["rows"] = [];
      let cursor: z.infer<typeof pageSchema>["nextCursor"] = { occurredAt: start.at, id: top };
      while (cursor !== null && rows.length < long.rows.length) {
        const page: z.infer<typeof pageSchema> = await read(cursor.occurredAt, cursor.id, 7);
        rows.push(...page.rows);
        cursor = page.nextCursor;
      }
      return { whole: long.rows, paged: rows.slice(0, long.rows.length) };
    });
    assert.deepEqual(paged, whole);
  });

  /* The view runs as its caller, so row security and grants hold, and only the server may read it. */
  void it("keeps the log's view behind the server's role", async () => {
    const [row] = z
      .tuple([
        z.object({ options: textList, readers: textList, write: z.boolean(), config: textList }),
      ])
      .parse(
        await db.transaction(async (sql) =>
          sql.unsafe(`
            select c.reloptions as options,
              (select json_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
                where has_table_privilege(r, c.oid, 'select')) as readers,
              has_table_privilege('service_role', c.oid, 'insert, update, delete') as write,
              (select p.proconfig from pg_catalog.pg_proc p
                where p.oid = to_regproc('public.portal_read_activity')) as config
            from pg_catalog.pg_class c where c.oid = 'public.portal_activity_entries'::regclass`),
        ),
      );
    assert.deepEqual(row.options, ["security_invoker=true"]);
    assert.deepEqual(row.readers, ["service_role"]);
    assert.equal(row.write, false);
    /* Without this, a filter that is off still shapes the plan and reads the whole history. */
    assert.ok(row.config.includes("plan_cache_mode=force_custom_plan"));
  });
});
