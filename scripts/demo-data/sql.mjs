/* Turns a generated dataset into one SQL script that replaces the branch's portal data in a single
   transaction. History tables (revisions, scheduling changes, the audit log) are derived inside
   the database from the inserted rows, the way each portal command writes them. */

/** The columns every row configured in Settings starts with. */
const CONFIG = `id uuid, name text, active boolean, version bigint,
  created_at timestamptz, updated_at timestamptz, created_by uuid, updated_by uuid`;

/** Each table's columns in insert order, written as the record definition the insert reads them
    with; every type is a single word. Billing accounts precede their entries. */
const TABLES = [
  [
    "staff_profiles",
    `user_id uuid, email text, display_name text, role text, active boolean,
    created_at timestamptz, updated_at timestamptz, onboarded_at timestamptz`,
  ],
  ["staff_tours", "staff_user_id uuid, tour text, status text, recorded_at timestamptz"],
  [
    "clinical_signers",
    `user_id uuid, enabled boolean, version bigint, configured_by uuid, configured_at timestamptz`,
  ],
  [
    "scheduling_locations",
    `${CONFIG},
    request_location text, street text, city text, region text, postal text, maps_query text`,
  ],
  ["scheduling_providers", `${CONFIG}, credentials text, bookable boolean, sort_order integer`],
  [
    "appointment_types",
    `${CONFIG},
    duration_minutes integer, buffer_before_minutes integer, buffer_after_minutes integer,
    sort_order integer, icon text, description text`,
  ],
  ["appointment_type_providers", "appointment_type_id uuid, provider_id uuid"],
  [
    "location_hours",
    "location_id uuid, weekday integer, open_minute integer, close_minute integer",
  ],
  [
    "location_closures",
    `id uuid, location_id uuid, closed_on date, note text,
    created_at timestamptz, created_by uuid`,
  ],
  [
    "provider_hours",
    `id uuid, provider_id uuid, location_id uuid,
    weekday integer, open_minute integer, close_minute integer, valid_from date`,
  ],
  [
    "provider_time_exceptions",
    `id uuid, provider_id uuid, location_id uuid, kind text, reason text,
    starts_at timestamptz, ends_at timestamptz`,
  ],
  [
    "patients",
    `id uuid, name text, date_of_birth date, phone text, email text, version bigint,
    created_at timestamptz, updated_at timestamptz, created_by uuid, updated_by uuid`,
  ],
  [
    "requests",
    `id uuid, name text, phone text, email text, location text, preferred_time text,
    message text, locale text, source_path text, status text,
    created_at timestamptz, updated_at timestamptz, follow_up_at timestamptz,
    record_handoff_at timestamptz, closed_at timestamptz, closure_reason text,
    appointment_at timestamptz, version bigint`,
  ],
  [
    "request_transitions",
    `id uuid, request_id uuid, from_state text, to_state text, command text, actor_email text,
    resulting_version bigint, idempotency_key uuid, occurred_at timestamptz,
    reason_code text, provenance text, prior_snapshot jsonb,
    call_again_at timestamptz, appointment_at timestamptz`,
  ],
  [
    "request_events",
    `id uuid, request_id uuid, type text, status text, meta jsonb,
    created_at timestamptz, updated_at timestamptz`,
  ],
  [
    "patient_request_links",
    "request_id uuid, patient_id uuid, linked_at timestamptz, linked_by uuid",
  ],
  [
    "appointments",
    `id uuid, patient_id uuid, provider_id uuid, location_id uuid,
    appointment_type_id uuid, source_request_id uuid,
    starts_at timestamptz, ends_at timestamptz,
    duration_minutes integer, buffer_before_minutes integer, buffer_after_minutes integer,
    reserved_from timestamptz, reserved_until timestamptz,
    status text, reason text, version bigint,
    created_at timestamptz, updated_at timestamptz, created_by uuid, updated_by uuid,
    request_workflow_managed boolean`,
  ],
  [
    "patient_clinical_records",
    `id uuid, patient_id uuid, appointment_id uuid,
    record_kind text, title text, service_date date, note_text text, status text, version bigint,
    author_id uuid, author_email text,
    signed_by uuid, signed_by_email text, signed_at timestamptz,
    created_at timestamptz, updated_at timestamptz, updated_by uuid`,
  ],
  [
    "patient_billing_accounts",
    `patient_id uuid, currency text, balance_cents bigint, version bigint,
    created_at timestamptz, updated_at timestamptz`,
  ],
  [
    "patient_billing_entries",
    `id uuid, patient_id uuid, appointment_id uuid, kind text,
    amount_cents bigint, resulting_balance_cents bigint, version bigint,
    description text, service_date date, payment_method text,
    actor_id uuid, actor_email text, occurred_at timestamptz`,
  ],
];

/** Portal data tables in delete order. Staff profiles and the audit log are handled separately. */
export const PORTAL_TABLES = [
  "patient_billing_receipts",
  "patient_billing_entries",
  "patient_billing_accounts",
  "clinical_command_receipts",
  "patient_clinical_revisions",
  "patient_clinical_records",
  "clinical_signers",
  "scheduling_command_receipts",
  "scheduling_changes",
  "appointments",
  "staff_schedule_preferences",
  "provider_time_exceptions",
  "provider_hours",
  "appointment_type_providers",
  "location_closures",
  "location_hours",
  "scheduling_providers",
  "scheduling_locations",
  "appointment_types",
  "patient_request_links",
  "patient_command_receipts",
  "patient_revisions",
  "patients",
  "request_command_receipts",
  "staff_request_receipts",
  "request_events",
  "request_transitions",
  "requests",
];

function json(value) {
  const text = JSON.stringify(value);
  if (text.includes("$j$")) throw new Error("Demo data contains the SQL payload delimiter");
  return `$j$${text}$j$::jsonb`;
}

const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;

function insert(table, definition, rows) {
  if (!rows.length) return "";
  const columns = definition.split(",").map((column) => column.trim());
  const names = columns.map((column) => column.split(" ")[0]).join(",");
  return `insert into public.${table} (${names})\n  select ${names} from jsonb_to_recordset(${json(rows)}) as x(${columns.join(",")});\n`;
}

const audit = (select) =>
  `insert into public.audit_log (actor_email,action,entity,entity_id,source,correlation_id,detail,at,created_at,updated_at)
  select actor_email,action,entity,entity_id,'staff',gen_random_uuid(),detail,at,at,at
  from (${select}) q(actor_email,action,entity,entity_id,detail,at);\n`;

/**
 * Wipes the portal's patient, request, scheduling, clinical and billing data, then inserts the
 * dataset. Keeps every admin profile outside @example.test and the operator; removes other staff
 * profiles (clinicians are re-inserted from the roster). Raises before touching anything if the
 * operator is not an active admin.
 */
export function resetSql(data) {
  const { rows, history, staff, meta } = data;
  const operator = literal(staff.operator.id);
  const clinicianIds = staff.clinicians.map((c) => literal(c.id)).join(",");
  let sql = `-- Demo data reset (seed ${meta.seed}, now ${meta.now}). Generated by scripts/demo-data-cli.mjs.\n`;
  sql += `do $demo$\nbegin\n`;
  sql += `if not exists (select 1 from public.staff_profiles where user_id = ${operator} and role = 'admin' and active) then
  raise exception 'The demo operator must be an active admin staff profile';
end if;\n`;
  for (const table of PORTAL_TABLES) sql += `delete from public.${table};\n`;
  sql += `delete from public.audit_log where source is not null;\n`;
  // The practice keeps its one settings row; the baseline offers one opening an hour.
  sql += `update public.scheduling_practice set booking_interval_minutes = 60, version = 1, updated_by = null, updated_at = now();\n`;
  sql += `delete from public.staff_profiles where user_id <> ${operator} and (role <> 'admin' or email like '%@example.test');\n`;

  for (const [table, definition] of TABLES) {
    /* Inserting providers and types pairs every provider with every type; the dataset's own
       pairs replace those defaults. */
    if (table === "appointment_type_providers") sql += `delete from public.${table};\n`;
    sql += insert(table, definition, rows[table]);
  }
  // Explicit booking orders leave the identity sequences behind; a new row takes the next position.
  for (const table of ["scheduling_providers", "appointment_types"])
    sql += `perform setval(pg_get_serial_sequence('public.${table}','sort_order'),coalesce((select max(sort_order) from public.${table}),0)+1,false);\n`;

  sql += `insert into public.patient_revisions (id,patient_id,version,command,before_record,after_record,request_id,actor_id,actor_email,occurred_at)
  select gen_random_uuid(), p.id, 1, 'create', null, to_jsonb(p) - 'search_text', x.request_id, p.created_by, s.email, p.created_at
  from public.patients p join public.staff_profiles s on s.user_id = p.created_by
  left join jsonb_to_recordset(${json(history.patientRequests)}) as x(patient_id uuid, request_id uuid) on x.patient_id = p.id;\n`;

  // Each scheduling change records the appointment as it stood at that version.
  sql += `insert into public.scheduling_changes (id,entity,entity_id,appointment_id,version,command,before_record,after_record,actor_id,actor_email,occurred_at,request_id,request_before,request_after_version,request_transition_id)
  select gen_random_uuid(),'appointment',x.appointment_id,x.appointment_id,x.version,x.command,
    lag(r.rec) over (partition by x.appointment_id order by x.version), r.rec, x.actor_id,x.actor_email,x.occurred_at,x.request_id,x.request_before,x.request_after_version,x.request_transition_id
  from jsonb_to_recordset(${json(history.appointmentSteps)}) as x(appointment_id uuid,version bigint,command text,actor_id uuid,actor_email text,occurred_at timestamptz,patch jsonb,request_id uuid,request_before jsonb,request_after_version bigint,request_transition_id uuid)
  join public.appointments a on a.id = x.appointment_id
  cross join lateral (select to_jsonb(a) || x.patch as rec) r;\n`;

  // An undo compensates the change just before it, as portal_save_scheduling_config records it.
  sql += `update public.scheduling_changes u set compensates_change_id = p.id
  from public.scheduling_changes p
  where u.command = 'undo' and p.entity = 'appointment' and p.appointment_id = u.appointment_id and p.version = u.version - 1;\n`;

  /* Settings changes, as portal_save_scheduling_settings records them: the entity's record after
     the change is its record now, and before it lacks the added item and carries the earlier
     version stamp. */
  sql += `insert into public.scheduling_changes (id,entity,entity_id,provider_id,location_id,version,command,before_record,after_record,actor_id,actor_email,occurred_at)
  select gen_random_uuid(),x.entity,x.entity_id,case when x.entity='provider' then x.entity_id end,case when x.entity='location' then x.entity_id end,
    (x.before_patch->>'version')::bigint+1,x.command,
    case x.entity
      when 'provider' then jsonb_set(r.rec,'{provider}',(r.rec->'provider')||x.before_patch)||jsonb_build_object('exceptions',
        (select coalesce(jsonb_agg(e order by n),'[]'::jsonb) from jsonb_array_elements(r.rec->'exceptions') with ordinality as t(e,n) where e->>'id'<>x.item_id::text))
      else r.rec||x.before_patch||jsonb_build_object('closures',
        (select coalesce(jsonb_agg(e order by n),'[]'::jsonb) from jsonb_array_elements(r.rec->'closures') with ordinality as t(e,n) where e->>'id'<>x.item_id::text))
    end,
    r.rec,x.actor_id,x.actor_email,x.occurred_at
  from jsonb_to_recordset(${json(history.settingsChanges)}) as x(entity text,entity_id uuid,command text,item_id uuid,before_patch jsonb,actor_id uuid,actor_email text,occurred_at timestamptz)
  cross join lateral (select public.portal_scheduling_settings_record(x.entity,x.entity_id) as rec) r;\n`;

  sql += `insert into public.patient_clinical_revisions (id,record_id,version,command,before_record,after_record,actor_id,actor_email,occurred_at)
  select gen_random_uuid(), c.id, v.version, v.command, v.before_record, v.after_record, c.author_id, c.author_email, v.occurred_at
  from public.patient_clinical_records c
  cross join lateral (select to_jsonb(c) || jsonb_build_object('status','draft','version',1,'signed_by',null,'signed_by_email',null,'signed_at',null,'updated_at',to_jsonb(c.created_at)) as draft) d
  cross join lateral (
    select 1::bigint as version, 'create'::text as command, null::jsonb as before_record, d.draft as after_record, c.created_at as occurred_at
    union all
    select 2, 'sign', d.draft, to_jsonb(c), c.signed_at where c.status = 'signed'
  ) v;\n`;

  sql += audit(
    `select s.email,'clinical.signer_permission_changed','clinical_signers',c.user_id,jsonb_build_object('enabled',true,'version',1),c.configured_at from public.clinical_signers c join public.staff_profiles s on s.user_id=c.configured_by where c.user_id in (${clinicianIds})`,
  );
  sql += audit(
    `select actor_email,'patient.create','patients',patient_id,jsonb_build_object('version',1,'request_id',request_id),occurred_at from public.patient_revisions`,
  );
  sql += audit(
    `select r.creator_email,'request.create','requests',r.id,jsonb_build_object('origin','staff'),r.created_at from jsonb_to_recordset(${json(history.staffRequests)}) as r(id uuid, creator_email text, created_at timestamptz)`,
  );
  sql += audit(
    `select actor_email,'request.workflow_command','requests',request_id,jsonb_build_object('command',command,'from',from_state,'to',to_state,'resulting_version',resulting_version),occurred_at from public.request_transitions`,
  );
  sql += audit(
    `select meta->>'author_email','request.note','requests',request_id,jsonb_build_object('length',char_length(meta->>'text')),created_at from public.request_events where type='note'`,
  );
  sql += audit(
    `select actor_email,'appointment.'||command,'appointments',appointment_id,jsonb_build_object('version',version,'status',after_record->>'status','compensates_change_id',compensates_change_id),occurred_at from public.scheduling_changes where entity='appointment'`,
  );
  sql += audit(
    `select actor_email,'scheduling.'||command,'scheduling',entity_id,jsonb_build_object('entity',entity,'version',version),occurred_at from public.scheduling_changes where entity<>'appointment'`,
  );
  // A New-request packet holds the requests still new when it was printed, oldest first.
  sql += audit(
    `select x.actor_email,'requests.print_new','requests',null::uuid,jsonb_build_object('row_count',n.row_count,'status_filter','new','request_ids',n.ids),x.at
    from jsonb_to_recordset(${json(history.printPackets)}) as x(actor_email text, at timestamptz)
    cross join lateral (select count(*)::int as row_count, jsonb_agg(r.id order by r.created_at, r.id) as ids from public.requests r
      where r.created_at < x.at and not exists (select 1 from public.request_transitions t where t.request_id = r.id and t.from_state = 'new' and t.occurred_at <= x.at)) n
    where n.row_count > 0`,
  );
  sql += audit(
    `select email,'auth.sign_in','staff',user_id,'{}'::jsonb,at from jsonb_to_recordset(${json(history.signIns)}) as x(user_id uuid, email text, at timestamptz)`,
  );
  sql += audit(
    `select actor_email,'clinical.'||command,'patient_clinical_records',record_id,jsonb_build_object('version',version,'status',after_record->>'status','amends_id',null),occurred_at from public.patient_clinical_revisions`,
  );
  sql += audit(
    `select actor_email,'billing.'||kind,'patient_billing',patient_id,jsonb_build_object('entry_id',id,'version',version),occurred_at from public.patient_billing_entries`,
  );
  sql += `end\n$demo$;\n`;
  return sql;
}

/** Row counts for every table the reset writes, plus the audit rows it derives. */
export const COUNTS_SQL = `select json_build_object(${[
  ...TABLES.map(([t]) => t),
  "patient_revisions",
  "scheduling_changes",
  "patient_clinical_revisions",
]
  .map((t) => `'${t}', (select count(*) from public.${t})`)
  .join(
    ", ",
  )}, 'audit_log', (select count(*) from public.audit_log where source is not null)) as counts`;
