import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { TransactionSql } from "postgres";
import { z } from "zod";

import { openDatabase } from "@/platform/database/client";
import type { Database } from "@/platform/database/client";
import { monthAvailabilityOutcomeSchema } from "@/domains/scheduling/contract/read-contracts";

import { databaseTarget } from "./target";

/* The booking calendar's month applies the opening rules in one set-based query, while the time
   picker's day read applies them one start at a time. These tests hold the two to one answer: a
   rule changed in only one of them fails here. */
const { postgresUrl, loopback } = databaseTarget(process.env);

interface Question {
  readonly actor: string;
  readonly month: string;
  readonly type: string;
  readonly patient: string | null;
}

const slotsSchema = z.array(
  z.object({
    provider: z.string(),
    location: z.string(),
    day: z.string(),
    slots: z.array(z.object({ startsAt: z.string(), time: z.string() })),
  }),
);
const settingsSchema = z.tuple([z.object({ interval: z.number() })]);
const MINUTE = 60_000;

/** The locks rpc.test.ts takes on staff_profiles beside this last 8 seconds; wait them out. */
const PATIENTLY =
  "select set_config('statement_timeout','30s',true),set_config('lock_timeout','30s',true)";

const orNull = (id: string | null) => (id === null ? "null" : `'${id}'`);

async function readMonth(sql: TransactionSql, ask: Question) {
  const [row] = z
    .tuple([z.object({ month: monthAvailabilityOutcomeSchema })])
    .parse(
      await sql.unsafe(
        `select public.portal_schedule_month_availability('${ask.actor}','${ask.month}','${ask.type}','any',${orNull(ask.patient)}) as month`,
      ),
    );
  assert.ok(row.month.ok);
  return row.month;
}

type Month = Awaited<ReturnType<typeof readMonth>>;
type MonthAvailabilityEntry = Month["days"][number]["providers"][number];

const entryKey = (provider: string, location: string, day: string) =>
  `${provider} ${location} ${day}`;

function entries(month: Month): Map<string, MonthAvailabilityEntry> {
  return new Map(
    month.days.flatMap((day) =>
      day.providers.map((entry) => [
        entryKey(entry.providerId, entry.locationId ?? "none", day.date),
        entry,
      ]),
    ),
  );
}

/**
 * What the calendar must offer, worked out from the day read: its quarter-hour starts, kept when
 * they fall on the practice clock's marks and begin after the opening before them has ended.
 */
async function openingsByDay(
  sql: TransactionSql,
  ask: Question,
  month: Month,
): Promise<Map<string, readonly { startsAt: string; time: string }[]>> {
  const [{ interval }] = settingsSchema.parse(
    await sql.unsafe("select public.portal_booking_interval() as interval"),
  );
  const list = (ids: readonly string[]) => `array[${ids.map((id) => `'${id}'`).join(",")}]::uuid[]`;
  const rows = slotsSchema.parse(
    await sql.unsafe(`
      select p::text as provider,l::text as location,d::date::text as day,
        public.portal_available_appointment_slots('${ask.actor}',p,l,d::date,'${ask.type}',
          ${orNull(ask.patient)})->'slots' as slots
      from unnest(${list(month.providers.map((provider) => provider.id))}) p
      cross join unnest(${list(month.locations.map((location) => location.id))}) l
      cross join generate_series(greatest(timestamp '${ask.month}',timestamp '${month.today}'),
        timestamp '${ask.month}'+interval '1 month'-interval '1 day',interval '1 day') d`),
  );
  const { durationMinutes, bufferBeforeMinutes, bufferAfterMinutes } = month.appointmentType;
  return new Map(
    rows.map((row) => {
      let until = Number.NEGATIVE_INFINITY;
      const open = row.slots.filter(({ startsAt, time }) => {
        const [hour, minute] = time.split(":").map(Number);
        const start = Date.parse(startsAt);
        if ((hour * 60 + minute) % interval !== 0) return false;
        if (start - bufferBeforeMinutes * MINUTE < until) return false;
        until = start + Math.max(durationMinutes + bufferAfterMinutes, interval) * MINUTE;
        return true;
      });
      return [entryKey(row.provider, row.location, row.day), open];
    }),
  );
}

/** Every provider, office and day still ahead; returns how many openings the two agreed on. */
async function assertAgrees(sql: TransactionSql, ask: Question, month: Month): Promise<number> {
  const shown = entries(month);
  let agreed = 0;
  for (const [key, open] of await openingsByDay(sql, ask, month)) {
    assert.deepEqual(
      shown.get(key)?.open ?? [],
      open.map(({ startsAt, time }) => ({ startsAt, time })),
      key,
    );
    agreed += open.length;
  }
  assert.equal(
    agreed,
    month.days.reduce((sum, day) => sum + day.open, 0),
  );
  return agreed;
}

/* Fictional rows, only ever inside a transaction that rolls back. */
const ID = {
  actor: "00000000-0000-4000-8000-00000000e001",
  clinic: "00000000-0000-4000-8000-00000000e002",
  allDay: "00000000-0000-4000-8000-00000000e003",
  tampa: "00000000-0000-4000-8000-00000000e004",
  lutz: "00000000-0000-4000-8000-00000000e005",
  visit: "00000000-0000-4000-8000-00000000e006",
  longPrep: "00000000-0000-4000-8000-00000000e007",
  patient: "00000000-0000-4000-8000-00000000e008",
  other: "00000000-0000-4000-8000-00000000e009",
} as const;
const NAME = "Month Availability";

/**
 * One provider keeps clinic hours, split by lunch, with one weekday at the other office; a last
 * visit would end by closing time, and its buffer would not. The other works midnight to
 * midnight, so every hour of the clock-change Sunday counts. `sunday` is that Sunday, and the days after it each break one rule.
 */
function fixture(sunday: string): string {
  const at = (days: number, time: string) =>
    `((date '${sunday}'+${days})+time '${time}') at time zone 'America/New_York'`;
  const book = (
    provider: string,
    location: string,
    patient: string,
    start: string,
    [before, minutes, after]: readonly [number, number, number],
    status = "scheduled",
  ) => `
    insert into public.appointments(patient_id,provider_id,location_id,appointment_type_id,
      starts_at,ends_at,duration_minutes,buffer_before_minutes,buffer_after_minutes,
      reserved_from,reserved_until,status,created_by,updated_by)
    select '${patient}','${provider}','${location}','${ID.visit}',s,s+make_interval(mins=>${minutes}),
      ${minutes},${before},${after},s-make_interval(mins=>${before}),
      s+make_interval(mins=>${minutes + after}),'${status}','${ID.actor}','${ID.actor}'
    from (select ${start} as s) x;`;
  return `
    insert into auth.users(id,email) values ('${ID.actor}','month.availability@mock.com');
    insert into public.staff_profiles(user_id,email,display_name,role,active,onboarded_at)
      values ('${ID.actor}','month.availability@mock.com','${NAME}','staff',true,now());
    insert into public.scheduling_providers(id,name,created_by,updated_by)
      values ('${ID.clinic}','${NAME} clinic','${ID.actor}','${ID.actor}'),
        ('${ID.allDay}','${NAME} all day','${ID.actor}','${ID.actor}');
    insert into public.scheduling_locations(id,name,request_location,created_by,updated_by)
      values ('${ID.tampa}','${NAME} Tampa','tampa','${ID.actor}','${ID.actor}'),
        ('${ID.lutz}','${NAME} Lutz','lutz','${ID.actor}','${ID.actor}');
    insert into public.appointment_types(id,name,duration_minutes,buffer_before_minutes,
        buffer_after_minutes,created_by,updated_by)
      values ('${ID.visit}','${NAME} visit',45,15,10,'${ID.actor}','${ID.actor}'),
        ('${ID.longPrep}','${NAME} long prep',60,720,30,'${ID.actor}','${ID.actor}');
    insert into public.appointment_type_providers(appointment_type_id,provider_id)
      select t,p from unnest(array['${ID.visit}','${ID.longPrep}']::uuid[]) t
      cross join unnest(array['${ID.clinic}','${ID.allDay}']::uuid[]) p on conflict do nothing;
    insert into public.patients(id,name,created_by,updated_by)
      values ('${ID.patient}','${NAME}','${ID.actor}','${ID.actor}'),
        ('${ID.other}','${NAME} other','${ID.actor}','${ID.actor}');
    update public.scheduling_providers set active=false,bookable=false
      where id not in ('${ID.clinic}','${ID.allDay}');
    update public.scheduling_locations set active=false where id not in ('${ID.tampa}','${ID.lutz}');
    update public.scheduling_practice set booking_interval_minutes=30;
    insert into public.provider_hours(provider_id,location_id,weekday,open_minute,close_minute,valid_from)
      select '${ID.clinic}'::uuid,case when w=4 then '${ID.lutz}'::uuid else '${ID.tampa}'::uuid end,
        w,h.o,h.c,date '2000-01-01'
      from generate_series(1,5) w cross join (values (480,720),(780,1040)) h(o,c)
      union all
      select '${ID.allDay}','${ID.tampa}',w,0,1440,date '2000-01-01' from generate_series(0,6) w;
    insert into public.provider_time_exceptions(provider_id,location_id,kind,starts_at,ends_at) values
      -- Tuesday is off at every office; Friday loses its afternoon, at Tampa alone.
      ('${ID.clinic}',null,'unavailable',${at(2, "00:00")},${at(3, "00:00")}),
      ('${ID.clinic}','${ID.tampa}','unavailable',${at(5, "13:00")},${at(5, "18:00")}),
      -- Thursday's work is at Lutz, so time off at Tampa does not touch it.
      ('${ID.clinic}','${ID.tampa}','unavailable',${at(4, "00:00")},${at(5, "00:00")}),
      -- Extra time at Lutz, through midnight. A 04:30 visit would start in it and overrun it.
      ('${ID.clinic}','${ID.lutz}','available',${at(6, "20:00")},${at(7, "04:50")});
    insert into public.location_closures(location_id,closed_on,created_by)
      values ('${ID.tampa}',date '${sunday}'+3,'${ID.actor}');
    ${book(ID.clinic, ID.tampa, ID.other, at(1, "08:20"), [20, 220, 0])}
    ${book(ID.clinic, ID.tampa, ID.other, at(1, "13:00"), [0, 200, 40])}
    ${book(ID.clinic, ID.tampa, ID.other, at(8, "08:20"), [20, 220, 0], "cancelled")}
    ${book(ID.allDay, ID.tampa, ID.other, at(9, "23:40"), [5, 50, 15])}
    ${book(ID.allDay, ID.tampa, ID.patient, at(8, "13:35"), [0, 25, 0])}`;
}

class RolledBack extends Error {}

void describe("the booking calendar's month against the day read", () => {
  let db: Database;

  before(() => {
    db = openDatabase(postgresUrl, undefined);
  });

  after(async () => {
    await db.close();
  });

  /** Read-only, so it also holds CI's Preview data to the rule. */
  void it("offers what the day read offers, on the data already there", async (t) => {
    const ask = await db.transaction(async (sql) => {
      await sql.unsafe(PATIENTLY);
      return z
        .array(z.object({ actor: z.string(), month: z.string(), type: z.string() }))
        .parse(
          await sql.unsafe(`
            select s.user_id::text as actor,t.id::text as type,
              (date_trunc('month',now() at time zone 'America/New_York')+interval '1 month')::date::text as month
            from (select user_id from public.staff_profiles
              where active and onboarded_at is not null order by user_id limit 1) s
            cross join (select id from public.appointment_types
              where active order by sort_order,id limit 1) t
            where exists(select 1 from public.scheduling_locations where active and request_location is not null)`),
        )
        .at(0);
    });
    if (ask === undefined) {
      t.skip("no onboarded staff member, visit type or office to read as");
      return;
    }
    await db.transaction(async (sql) => {
      await sql.unsafe(PATIENTLY);
      const question = { ...ask, patient: null };
      await assertAgrees(sql, question, await readMonth(sql, question));
    });
  });

  /* These write, so they run only against a local cluster, and roll back. */
  void describe("on days that each break a rule", { skip: !loopback }, () => {
    async function rolledBack(sunday: string, work: (sql: TransactionSql) => Promise<void>) {
      const run = db.transaction(async (sql) => {
        await sql.unsafe("select set_config('role','none',true)");
        await sql.unsafe(PATIENTLY);
        await sql.unsafe(fixture(sunday));
        await sql.unsafe("select set_config('role','service_role',true)");
        await work(sql);
        throw new RolledBack();
      });
      await assert.rejects(run, RolledBack);
    }

    /* Both clock changes: a day of 23 hours, and one that has 01:00 to 01:59 twice. */
    for (const { month, sunday } of [
      { month: "2199-03-01", sunday: "2199-03-10" },
      { month: "2199-11-01", sunday: "2199-11-03" },
    ]) {
      const day = (days: number) =>
        new Date(Date.parse(sunday) + days * 86_400_000).toISOString().slice(0, 10);

      void it(`agrees for every provider, office and day of ${month.slice(0, 7)}`, async () => {
        await rolledBack(sunday, async (sql) => {
          for (const [type, patient] of [
            [ID.visit, ID.patient],
            [ID.longPrep, null],
          ] as const) {
            const ask = { actor: ID.actor, month, type, patient };
            assert.ok((await assertAgrees(sql, ask, await readMonth(sql, ask))) > 25);
          }
        });
      });

      /* Worked out by hand, so a rule changed the same wrong way in both reads still fails. */
      void it(`names the openings and the reasons in ${month.slice(0, 7)}`, async () => {
        await rolledBack(sunday, async (sql) => {
          const ask = { actor: ID.actor, month, type: ID.visit };
          const alone = entries(await readMonth(sql, { ...ask, patient: null }));
          const seen = (provider: string, location: string, days: number, from = alone) => {
            const entry = from.get(entryKey(provider, location, day(days)));
            assert.ok(entry !== undefined);
            return [entry.reason, entry.booked, entry.open.map((slot) => slot.time)];
          };
          assert.deepEqual(seen(ID.clinic, "none", 0), ["no_hours", 0, []]);
          assert.deepEqual(seen(ID.clinic, ID.tampa, 1), ["booked_out", 2, []]);
          assert.deepEqual(seen(ID.clinic, ID.tampa, 2), ["time_off", 0, []]);
          assert.deepEqual(seen(ID.clinic, "none", 3), ["no_hours", 0, []]);
          const fullDay = ["08:30", "10:00", "13:30", "15:00"];
          assert.deepEqual(seen(ID.clinic, ID.lutz, 4), [null, 0, fullDay]);
          assert.deepEqual(seen(ID.clinic, ID.tampa, 5), [null, 0, ["08:30", "10:00"]]);
          assert.deepEqual(seen(ID.clinic, ID.lutz, 6), [null, 0, ["20:30", "22:00", "23:30"]]);
          assert.deepEqual(seen(ID.clinic, ID.lutz, 7), [null, 0, ["00:00", "01:30", "03:00"]]);
          assert.deepEqual(seen(ID.clinic, ID.tampa, 8), [null, 0, fullDay]);

          // The patient is with the other provider from 13:35 to 14:00, so 13:30 is not theirs.
          const withPatient = entries(await readMonth(sql, { ...ask, patient: ID.patient }));
          assert.deepEqual(seen(ID.clinic, ID.tampa, 8, withPatient), [
            null,
            0,
            ["08:30", "10:00", "14:00", "15:30"],
          ]);
        });
      });
    }
  });
});
