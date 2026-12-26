import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { TransactionSql } from "postgres";
import { z } from "zod";

import { openDatabase } from "@/platform/database/client";
import type { Database } from "@/platform/database/client";

import { databaseTarget } from "./target";

const { postgresUrl, loopback } = databaseTarget(process.env);

const countSchema = z.tuple([z.object({ count: z.number() })]);

/* Fictional rows, only ever inside a transaction that rolls back. The one visit type has the
   longest reserve the table checks allow: 12 hours before a start, 24 of visit, 12 after. */
const ID = {
  actor: "00000000-0000-4000-8000-00000000f001",
  provider: "00000000-0000-4000-8000-00000000f002",
  location: "00000000-0000-4000-8000-00000000f003",
  type: "00000000-0000-4000-8000-00000000f004",
  patient: "00000000-0000-4000-8000-00000000f005",
} as const;

const FIXTURE = `
  insert into auth.users(id,email) values ('${ID.actor}','schedule.reads@mock.com');
  insert into public.staff_profiles(user_id,email,display_name,role,active,onboarded_at)
    values ('${ID.actor}','schedule.reads@mock.com','Schedule Reads','staff',true,now());
  insert into public.scheduling_providers(id,name,created_by,updated_by)
    values ('${ID.provider}','Schedule Reads','${ID.actor}','${ID.actor}');
  insert into public.scheduling_locations(id,name,created_by,updated_by)
    values ('${ID.location}','Schedule Reads','${ID.actor}','${ID.actor}');
  insert into public.appointment_types(id,name,duration_minutes,buffer_before_minutes,
      buffer_after_minutes,created_by,updated_by)
    values ('${ID.type}','Schedule Reads',1440,720,720,'${ID.actor}','${ID.actor}');
  insert into public.appointment_type_providers(appointment_type_id,provider_id)
    values ('${ID.type}','${ID.provider}') on conflict do nothing;
  insert into public.patients(id,name,created_by,updated_by)
    values ('${ID.patient}','Schedule Reads','${ID.actor}','${ID.actor}');
  update public.scheduling_practice set booking_interval_minutes=60;`;

/** A visit whose reserved time is `[from, from + before + minutes + after)`. */
async function book(
  sql: TransactionSql,
  from: string,
  [before, minutes, after]: readonly [number, number, number],
): Promise<void> {
  await sql.unsafe(`
    insert into public.appointments(patient_id,provider_id,location_id,appointment_type_id,
      starts_at,ends_at,duration_minutes,buffer_before_minutes,buffer_after_minutes,
      reserved_from,reserved_until,created_by,updated_by)
    select '${ID.patient}','${ID.provider}','${ID.location}','${ID.type}',
      f+make_interval(mins=>${before}),f+make_interval(mins=>${before + minutes}),
      ${minutes},${before},${after},f,f+make_interval(mins=>${before + minutes + after}),
      '${ID.actor}','${ID.actor}'
    from (select ${from} as f) x`);
}

/** The local start of every opening offered on `day`, given one stretch the provider works. */
async function openings(sql: TransactionSql, day: string): Promise<string[]> {
  const rows = await sql.unsafe(`
    select to_char(starts_at at time zone 'America/New_York','YYYY-MM-DD HH24:MI') as start
    from public.portal_schedule_greedy_opens('${day}','${day}',array['${ID.provider}']::uuid[],
      '${ID.location}','${ID.type}') order by starts_at`);
  return z
    .array(z.object({ start: z.string() }))
    .parse(rows)
    .map((row) => row.start);
}

const local = (day: string, time = "00:00") => `timestamptz '${day} ${time} America/New_York'`;

class RolledBack extends Error {}

void describe("the Schedule's reads against the database", () => {
  let db: Database;

  before(() => {
    db = openDatabase(postgresUrl, undefined);
  });

  after(async () => {
    await db.close();
  });

  /** Read-only, so it also holds CI's Preview data to the rule. */
  void it("never offers time a booking already reserves", async () => {
    const [overlaps] = countSchema.parse(
      await db.transaction(async (sql) =>
        sql.unsafe(`
          select count(*)::int as count
          from public.portal_schedule_greedy_opens(current_date,current_date+45,null,null,null) o
          join public.appointments a on a.provider_id=o.provider_id and a.status<>'cancelled'
            and a.reserved_from<o.ends_at and a.reserved_until>o.starts_at`),
      ),
    );
    assert.equal(overlaps.count, 0);
  });

  /* These write, so they run only against a local cluster, and roll back. */
  void describe("at the edges of the days asked for", { skip: !loopback }, () => {
    async function rolledBack(work: (sql: TransactionSql) => Promise<void>): Promise<void> {
      const run = db.transaction(async (sql) => {
        // The locks rpc.test.ts takes on staff_profiles beside this last 8 seconds; wait them out.
        await sql.unsafe(
          "select set_config('role','none',true),set_config('statement_timeout','30s',true),set_config('lock_timeout','30s',true)",
        );
        await sql.unsafe(FIXTURE);
        await sql.unsafe("select set_config('role','service_role',true)");
        await work(sql);
        throw new RolledBack();
      });
      await assert.rejects(run, RolledBack);
    }

    async function works(sql: TransactionSql, from: string, until: string): Promise<void> {
      await sql.unsafe(`delete from public.appointments where provider_id='${ID.provider}'`);
      await sql.unsafe(
        `delete from public.provider_time_exceptions where provider_id='${ID.provider}'`,
      );
      await sql.unsafe(`
        insert into public.provider_time_exceptions(provider_id,location_id,kind,starts_at,ends_at)
        values ('${ID.provider}','${ID.location}','available',${from},${until})`);
    }

    /* An ordinary day, both clock changes, and a month's last day. */
    for (const day of ["2199-06-12", "2199-03-10", "2199-11-03", "2199-01-31"]) {
      void it(`sees every booking that reaches the first or last mark of ${day}`, async () => {
        await rolledBack(async (sql) => {
          const first = `${day} 00:00`;
          const last = `${day} 23:00`;
          const firstReserves = `(${local(day)}-interval '12 hours')`;
          const lastReservesUntil = `(${local(day, "23:00")}+interval '36 hours')`;

          // Working time that fits the first mark alone.
          const beforeFirst = `(${firstReserves}-interval '3 days')`;
          const firstOnly = `(${local(day)}+interval '36 hours')`;
          await works(sql, beforeFirst, firstOnly);
          assert.deepEqual(await openings(sql, day), [first]);
          // The longest booking there is, over at the instant the mark's time begins, then a minute later.
          await book(sql, `${firstReserves}-interval '48 hours'`, [720, 1440, 720]);
          assert.deepEqual(await openings(sql, day), [first]);
          await works(sql, beforeFirst, firstOnly);
          await book(sql, `${firstReserves}-interval '47 hours 59 minutes'`, [720, 1440, 720]);
          assert.deepEqual(await openings(sql, day), []);

          // Working time that fits the last mark alone.
          const lastOnly = `(${local(day, "23:00")}-interval '12 hours')`;
          await works(sql, lastOnly, lastReservesUntil);
          assert.deepEqual(await openings(sql, day), [last]);
          await book(sql, lastReservesUntil, [0, 1, 0]);
          assert.deepEqual(await openings(sql, day), [last]);
          await works(sql, lastOnly, lastReservesUntil);
          await book(sql, `${lastReservesUntil}-interval '1 minute'`, [0, 1, 0]);
          assert.deepEqual(await openings(sql, day), []);
          await sql.unsafe(
            `update public.appointments set status='cancelled' where provider_id='${ID.provider}'`,
          );
          assert.deepEqual(await openings(sql, day), [last]);
        });
      });
    }

    void it("counts a visit on the day and month it starts, not the one it runs into", async () => {
      await rolledBack(async (sql) => {
        await works(sql, local("2199-02-27"), local("2199-03-05"));
        await book(sql, local("2199-02-28", "23:59"), [0, 1, 0]);
        await book(sql, local("2199-03-01"), [0, 1, 0]);
        await book(sql, local("2199-03-01", "23:30"), [0, 1440, 0]);

        const visitsOn = async (day: string) => {
          const [read] = countSchema.parse(
            await sql.unsafe(`
              select count(*)::int as count
              from jsonb_array_elements(public.portal_schedule_day('${ID.actor}','${day}')->'providers') p
              cross join jsonb_array_elements(p.value->'appointments')
              where p.value->>'id'='${ID.provider}'`),
          );
          return read.count;
        };
        assert.equal(await visitsOn("2199-02-28"), 1);
        assert.equal(await visitsOn("2199-03-01"), 2);
        assert.equal(await visitsOn("2199-03-02"), 0);

        const bookedOn = async (month: string, day: string) => {
          const [read] = countSchema.parse(
            await sql.unsafe(`
              select (d.value->>'booked')::int as count
              from jsonb_array_elements(public.portal_schedule_month_summary('${ID.actor}',
                '${month}','${ID.location}')->'days') d
              where d.value->>'date'='${day}'`),
          );
          return read.count;
        };
        assert.equal(await bookedOn("2199-02-01", "2199-02-28"), 1);
        assert.equal(await bookedOn("2199-03-01", "2199-03-01"), 2);
        assert.equal(await bookedOn("2199-03-01", "2199-03-02"), 0);
      });
    });
  });
});
