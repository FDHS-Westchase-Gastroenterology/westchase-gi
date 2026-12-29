import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import { addDays } from "@/platform/time/week-calendar";

import { generateDemoData } from "../../../scripts/demo-data/generate.mjs";
import { exportTables } from "../../../scripts/demo-data/history.mjs";
import { clinicianRoster } from "../../../scripts/demo-data/roster.mjs";

/* Builds the former portal once more, from the commit that last had its database, in a disposable
   PostgreSQL on this machine. A fictional practice then works in it for a while through the former
   portal's own commands, its writes are stopped, and it is exported. So the importer is tried on
   what that database really writes, and not on what somebody remembers of it.

     node --import ./test/register.mjs medplum/importer/legacy/former-portal.ts \
       postgres://postgres@127.0.0.1:5432 test/support/former-portal */

const BASELINE = "5aad9eac";
const DATABASE = "former_portal";
const HERE = new URL("./", import.meta.url);
/** The roles its migrations make. They belong to the whole server, so they go with the database. */
const ROLES = ["anon", "authenticated", "service_role", "authenticator", "audit_retention"];

const [address = "", directory = ""] = process.argv.slice(2);
const server = new URL(address);
if (!["127.0.0.1", "localhost"].includes(server.hostname) || directory === "") {
  throw new Error("Name a PostgreSQL on this machine, and a folder for the export");
}

const inDatabase = (name: string) => new URL(`/${name}`, server).href;

/** Runs SQL and answers what it printed. */
function psql(database: string, input: string, ...more: readonly string[]): string {
  return execFileSync(
    "psql",
    [inDatabase(database), "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", ...more],
    { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}
const run = (sql: string) => psql(DATABASE, sql);
const fromBaseline = (path: string) =>
  execFileSync("git", ["show", `${BASELINE}:${path}`], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });

const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
const json = (value: unknown) => `${text(JSON.stringify(value))}::jsonb`;

function build(): void {
  psql("postgres", `drop database if exists ${DATABASE}`);
  for (const role of ROLES) psql("postgres", `drop role if exists ${role}`);
  psql("postgres", `create database ${DATABASE}`);
  run(fromBaseline("scripts/supabase-platform-shim.sql").replaceAll("wgi_fresh", DATABASE));
  const migrations = execFileSync(
    "git",
    ["ls-tree", "--name-only", BASELINE, "supabase/migrations/"],
    { encoding: "utf8" },
  );
  for (const path of migrations.trim().split("\n")) run(fromBaseline(path));
}

const ADMIN = { id: "00000000-0000-4000-8000-000000000000", email: "front.desk@mock.com" };
/** Somebody whose profile is gone by the time of the move. */
const LEFT = { id: "00000000-0000-4000-8000-0000000000f1", email: "dana.former@mock.com" };

/** Names for the clinicians, because this export is kept: nobody in it may be a real person. */
const INVENTED = ["Avery", "Blake", "Casey", "Drew", "Emery", "Finley", "Gray", "Harper"];

const rowsSchema = z.record(z.string(), z.array(z.record(z.string(), z.unknown())));

/** The practice as the demo data has it: staff, offices, providers, visit types and requests. */
function settle() {
  const roster: readonly {
    readonly key: string;
    readonly name: string;
    readonly email: string;
  }[] = clinicianRoster();
  const data = generateDemoData({
    seed: "former portal",
    now: Date.now(),
    staff: {
      operator: ADMIN,
      clinicians: Object.fromEntries(
        roster.map(({ key }, index) => [
          key,
          `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        ]),
      ),
    },
    profile: "intake",
  });
  let written = JSON.stringify(exportTables(data));
  for (const [index, { name, email }] of roster.entries()) {
    const surname = `Sample${index + 1}`;
    const real = name.replace(/^Dr\. |, .+$/gu, "");
    written = written
      .replaceAll(email, `${INVENTED[index]}.${surname}@mock.com`.toLowerCase())
      .replaceAll(real, `${INVENTED[index]} ${surname}`)
      .replaceAll(real.slice(real.lastIndexOf(" ") + 1), surname);
  }
  const tables = rowsSchema.parse(JSON.parse(written));
  const someone = (user: { readonly id: string; readonly email: string }, more: object) => ({
    ...tables.staff_profiles[0],
    id: randomUUID(),
    user_id: user.id,
    email: user.email,
    role: "staff",
    ...more,
  });
  const profiles = [
    ...tables.staff_profiles,
    someone(LEFT, { display_name: "Dana Former" }),
    someone(
      { id: randomUUID(), email: "sam.inactive@mock.com" },
      { display_name: "Sam Inactive", active: false },
    ),
    someone(
      { id: randomUUID(), email: "kim.uninvited@mock.com" },
      { display_name: "Kim Uninvited", active: false, onboarded_at: null },
    ),
  ];
  const all: Readonly<Record<string, readonly object[]>> = { ...tables, staff_profiles: profiles };
  const inserts = Object.entries(all)
    .filter(([, rows]) => rows.length > 0)
    .map(([name, rows]) => {
      const place = name === "analytics_daily" ? `private.${name}` : `public.${name}`;
      return `do $load$ declare names text; begin
        select string_agg(quote_ident(attname), ',') into names from pg_attribute
          where attrelid = '${place}'::regclass and attnum > 0 and not attisdropped and attgenerated = '';
        execute format('insert into ${place}(%1$s) select %1$s from jsonb_populate_recordset(null::${place}, $1) on conflict do nothing', names)
          using ${json(rows)};
      end $load$;`;
    });
  const users = profiles.map((row) => ({ id: row.user_id, email: row.email }));
  run(
    [
      "begin;",
      // The rows are whole already, so no trigger may add to them.
      "set local session_replication_role = replica;",
      `insert into auth.users(id, email) select id, email from jsonb_to_recordset(${json(users)}) as t(id uuid, email text);`,
      "delete from public.scheduling_practice;",
      ...inserts,
      "commit;",
    ].join("\n"),
  );
}

type Command = Readonly<Record<string, unknown>>;
const answerSchema = z.looseObject({ ok: z.boolean() });

const digestOf = (value: string) => createHash("sha256").update(value).digest("hex");

/** Gives one of the former portal's commands, and answers what it said. */
function ask(name: string, actor: string, command: Command) {
  const key = randomUUID();
  const answer = run(
    `select public.${name}(${text(actor)}, ${text(key)}, ${text(digestOf(key))}, ${json(command)})`,
  );
  return answerSchema.parse(JSON.parse(answer));
}

/** The same for one that has to work. */
function tell(name: string, actor: string, command: Command) {
  const answer = ask(name, actor, command);
  if (!answer.ok)
    throw new Error(`${name} refused ${String(command.kind)}: ${JSON.stringify(answer)}`);
  return answer;
}

const one = (sql: string) => {
  const found = run(sql);
  if (found === "") throw new Error(`Nothing found: ${sql}`);
  return found;
};
const numberOf = (table: string, id: string) =>
  Number(one(`select version from public.${table} where id = ${text(id)}`));

/** A decision about a request, as the former portal's server worked it out. */
function decide(requestId: string, actor: string, decision: Command, transitionId?: string) {
  const key = randomUUID();
  const now = one("select to_json(clock_timestamp()) #>> '{}'");
  const whole = {
    occurredAt: now,
    callAgainAt: null,
    bookingConfirmedAt: null,
    appointmentAt: null,
    closedAt: decision.state === "closed" ? now : null,
    closureReason: null,
    legacyReviewRequired: false,
    reasonCode: null,
    ...decision,
  };
  const answer = answerSchema.parse(
    JSON.parse(
      run(
        `select public.portal_execute_request_command(${text(actor)}, ${text(requestId)}, ${numberOf("requests", requestId)}, ${text(key)}, ${text(digestOf(key))}, ${json(whole)}, null, ${transitionId === undefined ? "null" : text(transitionId)})`,
      ),
    ),
  );
  if (!answer.ok) throw new Error(`${String(decision.command)}: ${JSON.stringify(answer)}`);
}

const caller = (name: string, phone: string, more: Command = {}): Command => ({
  name,
  phone,
  email: "",
  location: "any",
  preferred_time: "any",
  message: "",
  ...more,
});

function peopleAtWork() {
  return {
    signer: one(
      "select user_id from public.clinical_signers where enabled order by user_id limit 1",
    ),
    front: one(
      `select user_id from public.staff_profiles where role = 'staff' and active and onboarded_at is not null and user_id <> ${text(LEFT.id)} order by user_id desc limit 1`,
    ),
  };
}

/** Requests, from the website and from the phone, and everything staff could do about them. */
function workRequests(): Readonly<Record<"chosen" | "held", string>> {
  const recipients = ["desk.tampa@mock.com", "desk.lutz@mock.com", "desk.gone@mock.com"].map(
    (email) =>
      one(
        `select public.portal_add_notification_recipient(${text(ADMIN.email)}, ${text(email)}, 'Front desk', true)`,
      ),
  );
  const fromWebsite = (request: Command) =>
    one(
      `select public.portal_create_request_with_outbox(${json({ ...request, locale: "es", source_path: "/es/appointment" })})`,
    );
  const [chosen, held, gone, early] = [
    caller("Ana Ejemplo", "813-555-0101", {
      email: "ana@mock.com",
      message: "Prefiero por la tarde.",
    }),
    caller("Hector Muestra", "813-555-0102", { location: "lutz", preferred_time: "morning" }),
    caller("Nadie Ejemplo", "813-555-0103"),
    caller("Olga Muestra", "813-555-0104", { preferred_time: "afternoon" }),
  ].map((request) => fromWebsite(request));

  // What became of the emails, in the words the former website wrote afterwards.
  const [tampa, lutz, leaving] = recipients;
  const sent = (
    requestId: string,
    email: string,
    status: string,
    meta: object,
    id: string | null,
  ) =>
    `insert into public.request_events(request_id, type, recipient, provider_message_id, status, meta)
       values(${text(requestId)}, 'notification', ${text(email)}, ${id === null ? "null" : text(id)}, ${text(status)}, ${json(meta)});`;
  const settled = (requestId: string, recipientId: string, change: string) =>
    `update public.notification_outbox set ${change}, updated_at = now() where request_id = ${text(requestId)} and recipient_id = ${text(recipientId)};`;
  const rejected = { provider: "resend", reason: "rate_limited", provider_status_code: 429 };
  const timedOut = { provider: "resend", reason: "timeout", provider_status_code: null };
  run(
    [
      sent(
        chosen,
        "desk.tampa@mock.com",
        "accepted",
        { provider: "resend" },
        "fictional-message-1",
      ),
      settled(
        chosen,
        tampa,
        "status = 'delivered', attempts = 1, normalized_outcome = 'accepted', delivered_at = now()",
      ),
      sent(chosen, "desk.lutz@mock.com", "failed", rejected, null),
      settled(chosen, lutz, "status = 'failed', attempts = 1, normalized_outcome = 'rate_limited'"),
      sent(chosen, "desk.gone@mock.com", "accepted", { provider: "resend" }, "fictional-message-2"),
      settled(
        chosen,
        leaving,
        "status = 'delivered', attempts = 1, normalized_outcome = 'accepted', delivered_at = now()",
      ),
      sent(held, "desk.tampa@mock.com", "failed", timedOut, null),
      settled(held, tampa, "status = 'failed', attempts = 1, normalized_outcome = 'timeout'"),
      settled(
        held,
        lutz,
        "status = 'retry_pending', attempts = 2, normalized_outcome = 'transport_failure', available_at = now() + interval '5 minutes'",
      ),
      settled(early, tampa, "status = 'exhausted', attempts = 5, normalized_outcome = 'rejected'"),
      settled(
        early,
        lutz,
        "status = 'processing', attempts = 1, lease_until = now() + interval '1 minute'",
      ),
      `select public.portal_update_recipient_label(${text(ADMIN.email)}, ${text(lutz)}, 'Lutz');`,
      `select public.portal_toggle_notification_recipient(${text(ADMIN.email)}, ${text(lutz)}, false);`,
      `select public.portal_remove_notification_recipient(${text(ADMIN.email)}, ${text(leaving)});`,
    ].join("\n"),
  );

  const later = one("select to_json(now() + interval '3 days') #>> '{}'");
  decide(held, LEFT.email, {
    command: "record_contact_attempt",
    state: "contacted",
    reasonCode: "voicemail",
    callAgainAt: later,
  });
  decide(held, ADMIN.email, {
    command: "close_request",
    state: "closed",
    closureReason: "wont_schedule",
    reasonCode: "wont_schedule",
  });
  decide(held, ADMIN.email, { command: "reopen_request", state: "contacted", callAgainAt: later });
  decide(
    held,
    ADMIN.email,
    { command: "undo_latest_transition" },
    one(
      `select id from public.request_transitions where request_id = ${text(held)} order by resulting_version desc limit 1`,
    ),
  );
  const note = "Asked to be called after four.";
  const taken = one(
    `select public.portal_create_staff_request(${text(LEFT.email)}, ${text(randomUUID())}, ${json(caller("Terry Example", "727-555-0105", { email: null, message: null }))})`,
  );
  run(
    [
      `select public.portal_add_request_note(${text(LEFT.email)}, ${text(held)}, ${text(note)}, ${note.length});`,
      `select public.portal_set_request_legal_hold(${text(ADMIN.email)}, ${text(held)}, true, 'Matter 1');`,
      `select public.portal_set_request_legal_hold(${text(ADMIN.email)}, ${text(held)}, false, 'Matter 1 closed');`,
      `select public.portal_set_request_legal_hold(${text(ADMIN.email)}, ${text(held)}, true, 'Matter 2');`,
      // Calls from before calls were decisions: one that is over, one that was taken back.
      `select public.portal_log_call_outcome(${text(LEFT.email)}, ${text(taken)}, 'no_answer', 'No voicemail box', now() + interval '2 days');`,
      `select public.portal_delete_request_early(${text(ADMIN.email)}, ${text(gone)}, 'REF-2026-7');`,
    ].join("\n"),
  );
  const call = one(
    `select public.portal_log_call_outcome(${text(ADMIN.email)}, ${text(taken)}, 'not_actionable')`,
  );
  run(
    `select public.portal_undo_call_outcome(${text(ADMIN.email)}, ${text(taken)}, ${text(call)});`,
  );

  // Two that were already there when decisions began to be kept.
  const old = randomUUID();
  const booked = randomUUID();
  run(`begin;
    set local session_replication_role = replica;
    insert into public.requests(id, name, phone, location, preferred_time, locale, source_path, status, created_at, updated_at, closure_provenance, legacy_review_required)
      values(${text(old)}, 'Vera Example', '813-555-0106', 'any', 'any', 'en', '/en/contact', 'closed', now() - interval '90 days', now() - interval '80 days', 'migration_unconverted', true);
    insert into public.requests(id, name, phone, location, preferred_time, locale, source_path, status, version, created_at, updated_at, record_handoff_at)
      values(${text(booked)}, 'Walt Example', '813-555-0107', 'any', 'any', 'en', '/en/appointment', 'booked', 2, now() - interval '70 days', now() - interval '60 days', now() - interval '65 days');
    insert into public.request_transitions(request_id, from_state, to_state, command, actor_email, resulting_version, idempotency_key, occurred_at, provenance, prior_snapshot)
      values(${text(booked)}, 'closed', 'booked', 'confirm_booking_handoff', 'migration@system.invalid', 2, ${text(randomUUID())}, now() - interval '60 days', 'migration',
        ${json({ state: "closed", callAgainAt: null, bookingConfirmedAt: null, closureReason: null, legacyReviewRequired: true })});
    commit;`);
  decide(old, ADMIN.email, {
    command: "classify_legacy_closure",
    state: "closed",
    closureReason: "not_actionable",
    reasonCode: "not_actionable",
  });
  return { chosen, held };
}

const PATIENT = {
  name: "Ana Ejemplo",
  dateOfBirth: "1961-05-04",
  phone: "813-555-0101",
  email: null,
};

function workPatients(actor: string, requests: Readonly<Record<"chosen" | "held", string>>) {
  const patient = (command: Command) =>
    z.string().parse(tell("portal_execute_patient_command", actor, command).patientId);
  const change = (kind: string, patientId: string, more: Command) => {
    tell("portal_execute_patient_command", ADMIN.id, {
      kind,
      patientId,
      expectedVersion: numberOf("patients", patientId),
      ...more,
    });
  };
  const ana = patient({ kind: "create", patient: PATIENT, requestId: requests.chosen });
  change("update", ana, {
    patient: { ...PATIENT, name: "Ana María Ejemplo", email: "ana@mock.com" },
  });
  const hector = patient({
    kind: "create",
    patient: { ...PATIENT, name: "Hector Muestra", phone: null },
  });
  change("link_request", hector, { requestId: requests.held });
  change("unlink_request", hector, { requestId: requests.held });
  const olga = patient({ kind: "create", patient: { ...PATIENT, name: "Olga Muestra" } });
  change("set_archived", olga, { archived: true });
  return { ana, hector };
}

/** Finds a provider, an office and a visit type that go together, and books the first free time. */
function workVisits(
  actor: string,
  people: Readonly<Record<"ana" | "hector", string>>,
  requestId: string,
) {
  const place = z
    .object({
      provider: z.string(),
      office: z.string(),
      weekday: z.number(),
      open: z.number(),
      type: z.string(),
      version: z.number(),
    })
    .parse(
      JSON.parse(
        one(`select json_build_object('provider', h.provider_id, 'office', h.location_id, 'weekday', h.weekday, 'open', h.open_minute, 'type', t.id, 'version', t.version)
          from public.provider_hours h join public.scheduling_providers p on p.id = h.provider_id and p.active and p.bookable
          join public.appointment_type_providers tp on tp.provider_id = p.id join public.appointment_types t on t.id = tp.appointment_type_id and t.active
          where h.valid_to is null and h.close_minute - h.open_minute >= 240 order by p.sort_order, h.weekday, t.sort_order limit 1`),
      ),
    );
  const today = one("select (now() at time zone 'America/New_York')::date");
  const ahead = (place.weekday - new Date(`${today}T12:00:00Z`).getUTCDay() + 7) % 7;
  const dayAfter = (weeks: number) => addDays(today, ahead + 7 * weeks);
  const at = (weeks: number, minutes: number) =>
    one(
      `select to_json((${text(dayAfter(weeks))}::date + make_interval(mins => ${minutes})) at time zone 'America/New_York') #>> '{}'`,
    );
  const where = {
    providerId: place.provider,
    locationId: place.office,
    appointmentTypeId: place.type,
    expectedTypeVersion: place.version,
  };
  const first = Math.ceil(place.open / 60) * 60;
  /** Books in the first of the coming weeks in which nothing is in the way. */
  const book = (patientId: string, hour: number, more: Command = {}) => {
    for (let weeks = 2; weeks < 12; weeks += 1) {
      const answer = ask("portal_execute_appointment_command", actor, {
        kind: "book",
        patientId,
        ...where,
        sourceRequestId: null,
        startsAt: at(weeks, first + hour * 60),
        ...more,
      });
      if (answer.ok) return { id: z.string().parse(answer.id), weeks };
    }
    throw new Error("No free time was found");
  };
  const act = (kind: string, id: string, more: Command = {}) =>
    tell("portal_execute_appointment_command", actor, {
      kind,
      id,
      expectedVersion: numberOf("appointments", id),
      ...more,
    });
  const request = () => ({ requestVersion: numberOf("requests", requestId) });

  const { id: visit, weeks } = book(people.ana, 0, { sourceRequestId: requestId, ...request() });
  act("reschedule", visit, {
    ...where,
    startsAt: at(weeks, first + 120),
    reason: "Patient asked for a later time",
    ...request(),
  });
  const other = book(people.hector, 1).id;
  act("cancel", other, { reason: "Patient called" });
  act("undo", other);
  act("cancel", book(people.hector, 3).id, { reason: "Provider is away" });
  // Booked from a request in the days when the two did not follow each other yet.
  const loose = book(people.ana, 3).id;
  run(`begin;
    set local session_replication_role = replica;
    update public.appointments set source_request_id = (select id from public.requests where status = 'closed' and not legacy_review_required order by id limit 1) where id = ${text(loose)};
    update public.scheduling_changes c set after_record = c.after_record || jsonb_build_object('source_request_id', a.source_request_id)
      from public.appointments a where a.id = c.entity_id and a.id = ${text(loose)};
    commit;`);
  return { visit, other, ...place, dayAfter };
}

function workRecords(signer: string, patientId: string, visit: string): void {
  const clinical = (actor: string, command: Command) =>
    z.string().parse(tell("portal_execute_clinical_command", actor, command).id);
  const act = (kind: string, recordId: string, more: Command = {}, actor = signer) =>
    clinical(actor, {
      kind,
      recordId,
      expectedVersion: numberOf("patient_clinical_records", recordId),
      ...more,
    });
  const note = (noteText: string) => ({
    kind: "note",
    title: "Office visit",
    serviceDate: "2026-12-01",
    noteText,
  });
  const create = (content: Command, appointmentId: string | null = null) =>
    clinical(signer, { kind: "create", patientId, appointmentId, content });
  const first = create(note("Fictional: reflux."), visit);
  act("update_draft", first, { content: note("Fictional: reflux, better at night.") });
  act("sign", first);
  const second = act("amend", first, { content: note("Fictional: reflux, worse at night.") });
  act("sign", second);
  act("enter_in_error", second, { reason: "Wrong patient's history" });
  act("amend", first, { content: note("Fictional: reflux, unchanged.") });
  create({
    kind: "document_reference",
    title: "Outside colonoscopy",
    serviceDate: null,
    documentSource: "Fictional Hospital",
    documentReference: "DOC-0001",
    documentSha256: digestOf("fictional document"),
  });
  for (const [expectedVersion, enabled] of [true, false].entries()) {
    clinical(ADMIN.id, { kind: "set_signer", userId: ADMIN.id, expectedVersion, enabled });
  }

  const billing = (kind: string, command: Command) =>
    z.string().parse(
      tell("portal_execute_billing_command", ADMIN.id, {
        kind,
        patientId,
        expectedVersion: Number(
          run(
            `select coalesce((select version from public.patient_billing_accounts where patient_id = ${text(patientId)}), 0)`,
          ),
        ),
        ...command,
      }).entryId,
    );
  const charge = billing("charge", {
    description: "Office visit",
    appointmentId: visit,
    amountCents: 12_500,
    externalReference: null,
    serviceDate: "2026-12-01",
  });
  const payment = billing("payment", {
    description: "Card at the desk",
    appointmentId: null,
    amountCents: 5000,
    externalReference: "T-1",
    method: "card",
  });
  billing("refund", {
    description: "Paid twice",
    paymentId: payment,
    amountCents: 2000,
    externalReference: null,
  });
  billing("adjustment", {
    description: "Courtesy",
    appointmentId: null,
    amountCents: -500,
    externalReference: null,
  });
  billing("reverse", { description: "Wrong visit", entryId: charge });
}

/** The Settings window, and last of all one day's hours, whose Undo is still to be had. */
function workSettings({
  provider,
  office,
  dayAfter,
}: Pick<ReturnType<typeof workVisits>, "dayAfter" | "office" | "provider">): void {
  const settings = (command: Command) => {
    tell("portal_save_scheduling_settings", ADMIN.id, command);
  };
  const practice = one("select id from public.scheduling_practice");
  tell("portal_set_booking_interval", ADMIN.id, {
    kind: "set_booking_interval",
    id: practice,
    expectedVersion: numberOf("scheduling_practice", practice),
    minutes: 30,
  });
  const away = { allDay: true, startMinute: null, endMinute: null, dryRun: false };
  settings({
    kind: "add_time_off",
    id: provider,
    startsOn: dayAfter(20),
    endsOn: dayAfter(20),
    reason: "conference",
    ...away,
  });
  // The first candidate can be a holiday already closed in the fictional practice.
  const painting = one(`select day::date from generate_series(
    ${text(dayAfter(21))}::timestamp, ${text(dayAfter(25))}::timestamp, interval '1 week') day
    where not exists (select 1 from public.location_closures
      where location_id = ${text(office)} and closed_on = day::date)
    order by day limit 1`);
  settings({
    kind: "add_location_closure",
    id: office,
    closedOn: painting,
    closedThrough: painting,
    note: "Painting",
    dryRun: false,
  });
  const second = one(
    `select id from public.scheduling_providers where active and id <> ${text(provider)} order by sort_order limit 1`,
  );
  const profile = one(
    `select json_build_object('expectedVersion', profile_version, 'credentials', credentials, 'bookable', bookable) from public.scheduling_providers where id = ${text(second)}`,
  );
  const dayHours = (providerId: string, windows: readonly object[]) => {
    tell("portal_set_provider_day_hours", ADMIN.id, {
      providerId,
      date: dayAfter(15),
      scope: "date",
      windows,
      expectedVersion: numberOf("scheduling_providers", providerId),
      dryRun: false,
    });
  };
  // This one can't be taken back any more, because the provider changed after it.
  dayHours(second, []);
  settings({
    kind: "set_provider_profile",
    id: second,
    ...z.record(z.string(), z.unknown()).parse(JSON.parse(profile)),
    name: "Morgan Sample",
  });
  dayHours(provider, [{ locationId: office, openMinute: 600, closeMinute: 720 }]);
}

/** What the portal remembered for each person, and what it counted. */
function leaveTraces(front: string, provider: string): void {
  const release = "2026-12-fictional";
  run(
    [
      `select public.portal_open_staff_release(${text(front)}, ${text(release)});`,
      `select public.portal_record_staff_release_guide_open(${text(front)}, ${text(release)});`,
      `select public.portal_record_staff_release_dismiss(${text(front)}, ${text(release)});`,
      `select public.portal_open_staff_release(${text(ADMIN.id)}, ${text(release)});`,
      `select public.portal_acknowledge_staff_release(${text(ADMIN.id)}, ${text(release)});`,
      `select public.portal_set_staff_tour(${text(ADMIN.id)}, 'admin', 'skipped');`,
      `select public.portal_remember_week_provider(${text(front)}, ${text(provider)});`,
      `select public.portal_prepare_new_request_print_packet(${text(ADMIN.email)});`,
      `select public.portal_record_staff_password_reset(${text(front)});`,
      ...["en", "en", "es"].map(
        (locale) =>
          `select public.portal_record_analytics_event('page_view', '/[locale]/appointment', ${text(locale)}, 'mobile');`,
      ),
      // Written by the website and not by a function.
      `insert into public.audit_log(actor_email, action, entity, entity_id, source, detail) values(${text(ADMIN.email)}, 'auth.sign_in', 'staff', ${text(ADMIN.id)}, 'staff', '{}');`,
      `insert into public.audit_log(actor_email, action, entity, entity_id, source, detail) select ${text(ADMIN.email)}, 'audit.external_outcome', 'audit_log', id, 'staff', '{"outcome":"confirmed"}' from public.audit_log where action = 'auth.sign_in' and entity_id = ${text(ADMIN.id)} order by at desc limit 1;`,
      `delete from public.staff_profiles where user_id = ${text(LEFT.id)};`,
    ].join("\n"),
  );
}

function takeOut(): void {
  const file = (name: string) => fileURLToPath(new URL(name, HERE));
  psql(DATABASE, "", "-f", file("freeze.sql"));
  let isOpen = true;
  try {
    run("update public.requests set version = version");
  } catch {
    isOpen = false;
  }
  if (isOpen) throw new Error("The former portal still takes writes");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  psql(DATABASE, "", "-v", `dir=${directory}`, "-f", file("export.sql"));
}

build();
settle();
const { signer, front } = peopleAtWork();
const requests = workRequests();
const people = workPatients(front, requests);
const visits = workVisits(front, people, requests.chosen);
workRecords(signer, people.ana, visits.visit);
workSettings(visits);
leaveTraces(front, visits.provider);
takeOut();
