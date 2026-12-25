-- Squashed schema and Production data migrations for the appointment workflow and four-destination
-- staff portal: extensions, workflow state & transitions, staff intake receipts, staff tours,
-- append-only audit log with audit_retention expiry definer, patients, scheduling, billing,
-- clinical records, activity view, indexes, triggers, RLS, and least-privilege grants.

create extension if not exists pg_trgm with schema extensions;
create extension if not exists btree_gist with schema extensions;
create extension if not exists unaccent with schema extensions;

-- Search normalization helper used by trigram expression indexes on patients and requests.
-- A name's words, lowercased and unaccented, with punctuation dropped and every word led by a
-- space, so a word start is a LIKE on ' <token>%'. "Mary-Kate O'Brien" keys as
-- ' mary kate obrien' and "María Pérez" as ' maria perez', so staff need not type the accents.
-- The dictionary is named explicitly, which is what makes unaccent safe to call immutable.
create function public.portal_name_key(p_name text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select ' ' || btrim(regexp_replace(regexp_replace(
    lower(extensions.unaccent('extensions.unaccent'::regdictionary, p_name)),
    '[^[:alnum:][:space:]-]', '', 'g'), '[[:space:]-]+', ' ', 'g'))
$$;
revoke execute on function public.portal_name_key(p_name text) from public, anon, authenticated;
grant execute on function public.portal_name_key(p_name text) to service_role;

-- ============================================================================
-- 1. Appointment-request workflow authority, transitions, receipts, and outbox
-- ============================================================================

alter table public.requests drop constraint requests_status_valid;
alter table public.requests drop constraint requests_closure_state_valid;
alter table public.requests
  add column version bigint not null default 1,
  add column legacy_review_required boolean not null default false,
  add column closure_reason text,
  add column closure_provenance text,
  add column appointment_at timestamptz;

comment on column public.requests.appointment_at is
  'When the appointment is scheduled. Null means the time is unknown, never "no appointment". Only a booked request may carry one.';

-- Preserve evidence without pretending the coarse legacy value was a typed reason.
update public.requests set
  status = case
    when status = 'scheduled' then 'booked'
    when status = 'closed' and closure_disposition = 'converted' then 'booked'
    else status
  end,
  follow_up_at = case when status = 'contacted' then follow_up_at else null end,
  record_handoff_at = case
    when status = 'scheduled' then pg_catalog.statement_timestamp()
    when status = 'closed' and closure_disposition = 'converted'
      then greatest(coalesce(record_handoff_at, pg_catalog.statement_timestamp()), pg_catalog.statement_timestamp())
    when status in ('new','contacted') then null else record_handoff_at end,
  closed_at = case when status = 'closed' and closure_disposition <> 'unconverted' then null else closed_at end,
  legacy_review_required = status = 'closed' and closure_disposition is null,
  closure_provenance = case when status = 'closed' and closure_disposition = 'unconverted' then 'migration_unconverted' end;

alter table public.requests
  add constraint requests_status_valid check (status in ('new','contacted','booked','closed')),
  add constraint requests_closure_reason_valid check (
    closure_reason is null or closure_reason in ('not_actionable', 'wont_schedule', 'no_further_contact')
  ),
  add constraint requests_workflow_shape_valid check (
    (status = 'new' and follow_up_at is null and record_handoff_at is null and closed_at is null and closure_reason is null and not legacy_review_required)
    or (status = 'contacted' and record_handoff_at is null and closed_at is null and closure_reason is null and not legacy_review_required)
    or (status = 'booked' and follow_up_at is null and record_handoff_at is not null and closed_at is null and closure_reason is null and not legacy_review_required)
    or (status = 'closed' and follow_up_at is null and record_handoff_at is null and (
      (legacy_review_required and closed_at is null and closure_reason is null)
      or (not legacy_review_required and closed_at is not null and (closure_reason is not null or closure_provenance = 'migration_unconverted'))
    ))
  ),
  add constraint requests_appointment_at_valid check (appointment_at is null or status = 'booked');

create index requests_open_name_key_idx on public.requests
  using gin (public.portal_name_key(name) extensions.gin_trgm_ops) where status <> 'closed';
create index requests_open_phone_digits_idx on public.requests
  using gin (regexp_replace(phone, '[^0-9]', '', 'g') extensions.gin_trgm_ops) where status <> 'closed';
create index requests_closed_name_key_idx on public.requests
  using gin (public.portal_name_key(name) extensions.gin_trgm_ops) where status = 'closed';

create table public.request_transitions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  from_state text not null check (from_state in ('new','contacted','booked','closed')),
  to_state text not null check (to_state in ('new','contacted','booked','closed')),
  command text not null check (command in (
    'record_contact_attempt', 'record_contact_and_close', 'confirm_booking_handoff', 'close_request',
    'reopen_request', 'set_call_again', 'undo_latest_transition', 'classify_legacy_closure'
  )),
  actor_email text not null check (actor_email = pg_catalog.btrim(actor_email) and actor_email <> '' and pg_catalog.char_length(actor_email) <= 254),
  resulting_version bigint not null check (resulting_version > 0),
  idempotency_key uuid not null,
  occurred_at timestamptz not null,
  reason_code text check (reason_code is null or reason_code in (
    'reached_follow_up', 'reached', 'voicemail', 'no_answer', 'not_actionable', 'wont_schedule', 'booked'
  )),
  compensates_transition_id uuid references public.request_transitions(id),
  provenance text not null check (provenance in ('staff','migration','legacy_review')),
  prior_snapshot jsonb not null,
  call_again_at timestamptz,
  appointment_at timestamptz,
  unique (request_id, resulting_version)
);
create index request_transitions_request_idx on public.request_transitions(request_id, occurred_at desc);
create index request_transitions_compensates_idx on public.request_transitions (compensates_transition_id)
  where compensates_transition_id is not null;

-- Backfill initial migration transitions for pre-existing booked requests before adding NOT VALID
-- constraints that govern all post-migration transitions.
insert into public.request_transitions(request_id,from_state,to_state,command,actor_email,resulting_version,idempotency_key,occurred_at,provenance,prior_snapshot)
select id, 'closed', 'booked', 'confirm_booking_handoff', 'migration@system.invalid', 1,
  pg_catalog.gen_random_uuid(), pg_catalog.statement_timestamp(), 'migration',
  pg_catalog.jsonb_build_object('state','closed','callAgainAt',null,'bookingConfirmedAt',null,'closedAt',null,'closureReason',null,'legacyReviewRequired',false)
from public.requests where status='booked';

-- NOT VALID is intentional: older rows predate call_again_at and appointment_at evidence and stay
-- truthful; PostgreSQL still enforces both checks for every new or updated transition row.
alter table public.request_transitions
  add constraint request_transitions_call_again_at_valid check (
    (command in ('reopen_request', 'set_call_again')) = (call_again_at is not null)
  ) not valid,
  add constraint request_transitions_semantic_command_valid check (
    provenance = 'migration'
    or (
      command = 'record_contact_attempt'
      and provenance = 'staff'
      and from_state in ('new', 'contacted')
      and to_state = 'contacted'
      and reason_code in ('reached_follow_up', 'voicemail', 'no_answer')
      and compensates_transition_id is null
      and appointment_at is null
    )
    or (
      command = 'record_contact_and_close'
      and provenance = 'staff'
      and from_state in ('new', 'contacted')
      and to_state = 'closed'
      and reason_code is not null
      and reason_code in ('reached', 'voicemail', 'no_answer')
      and compensates_transition_id is null
      and call_again_at is null
      and appointment_at is null
    )
    or (
      command = 'confirm_booking_handoff'
      and provenance = 'staff'
      and from_state in ('new', 'contacted')
      and to_state = 'booked'
      and reason_code is null
      and compensates_transition_id is null
      and appointment_at is not null
    )
    or (
      command = 'close_request'
      and provenance = 'staff'
      and from_state in ('new', 'contacted', 'booked')
      and to_state = 'closed'
      and (
        (from_state = 'new' and reason_code = 'not_actionable')
        or (from_state = 'contacted' and reason_code in ('not_actionable', 'wont_schedule'))
        or (from_state = 'booked' and reason_code = 'wont_schedule')
      )
      and compensates_transition_id is null
      and appointment_at is null
    )
    or (
      command = 'reopen_request'
      and provenance = 'staff'
      and from_state in ('booked', 'closed')
      and to_state = 'contacted'
      and reason_code is null
      and compensates_transition_id is null
      and call_again_at is not null
      and appointment_at is null
    )
    or (
      command = 'set_call_again'
      and provenance = 'staff'
      and from_state = 'contacted'
      and to_state = 'contacted'
      and reason_code is null
      and compensates_transition_id is null
      and call_again_at is not null
      and appointment_at is null
    )
    or (
      command = 'undo_latest_transition'
      and provenance = 'staff'
      and reason_code is null
      and compensates_transition_id is not null
      and call_again_at is null
      and appointment_at is null
    )
    or (
      command = 'classify_legacy_closure'
      and provenance = 'legacy_review'
      and from_state = 'closed'
      and (
        (to_state = 'booked' and reason_code = 'booked')
        or (to_state = 'closed' and reason_code in ('not_actionable', 'wont_schedule'))
      )
      and compensates_transition_id is null
      and call_again_at is null
      and appointment_at is null
    )
  ) not valid;

create table public.request_command_receipts (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  idempotency_key uuid not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  result jsonb not null,
  created_at timestamptz not null default pg_catalog.now(),
  unique (request_id, idempotency_key)
);
create index request_command_receipts_request_idx on public.request_command_receipts(request_id);

create table public.notification_outbox (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  kind text not null check (kind = 'new_request'),
  recipient_id uuid not null references public.notification_recipients(id) on delete cascade,
  delivery_key uuid not null default pg_catalog.gen_random_uuid() unique,
  status text not null default 'pending' check (status in ('pending','processing','delivered','failed','retry_pending','exhausted')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default pg_catalog.now(),
  lease_until timestamptz,
  normalized_outcome text check (normalized_outcome is null or normalized_outcome in ('accepted','unconfigured','timeout','rate_limited','rejected','transport_failure')),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  delivered_at timestamptz
);
create index notification_outbox_claim_idx on public.notification_outbox(available_at, created_at)
  where status in ('pending','retry_pending');
create index notification_outbox_request_idx on public.notification_outbox(request_id);

create table public.staff_request_receipts (
  idempotency_key uuid primary key,
  actor_email text not null
    constraint staff_request_receipts_actor_valid check (
      actor_email = pg_catalog.lower(pg_catalog.btrim(actor_email))
      and actor_email <> ''
      and pg_catalog.char_length(actor_email) <= 254
    ),
  payload_fingerprint text not null
    constraint staff_request_receipts_fingerprint_valid
      check (payload_fingerprint ~ '^[0-9a-f]{64}$'),
  request_id uuid not null unique references public.requests(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now()
);

alter table public.request_transitions enable row level security;
alter table public.request_command_receipts enable row level security;
alter table public.notification_outbox enable row level security;
alter table public.staff_request_receipts enable row level security;
revoke all on public.request_transitions, public.request_command_receipts, public.notification_outbox
  from public, anon, authenticated;
grant select, insert on public.request_transitions to service_role;
grant select, insert on public.request_command_receipts to service_role;
grant select, insert, update on public.notification_outbox to service_role;
revoke all on public.staff_request_receipts from public, anon, authenticated, service_role;
grant select, insert on public.staff_request_receipts to service_role;

-- ============================================================================
-- 2. Per-role staff tours (replaces staff_profiles.portal_tour_dismissed_at)
-- ============================================================================

create table public.staff_tours (
  staff_user_id uuid not null references public.staff_profiles(user_id) on delete cascade,
  tour text not null constraint staff_tours_tour_valid check (tour in ('front_desk','admin')),
  status text not null
    constraint staff_tours_status_valid check (status in ('pending','finished','skipped')),
  recorded_at timestamptz not null default now(),
  primary key (staff_user_id, tour)
);
alter table public.staff_tours enable row level security;
revoke all on table public.staff_tours from public, anon, authenticated;
grant select, insert, update, delete on table public.staff_tours to service_role;

-- Backfill staff_tours from staff_profiles.portal_tour_dismissed_at before retiring the old column.
insert into public.staff_tours (staff_user_id, tour, status, recorded_at)
select p.user_id,
  case p.role when 'admin' then 'admin' else 'front_desk' end,
  case when exists (
    select 1 from public.audit_log a
    where a.action = 'staff.tour_complete' and a.actor_email = p.email
      and a.at >= p.portal_tour_dismissed_at - interval '1 minute'
  ) then 'finished' else 'skipped' end,
  p.portal_tour_dismissed_at
from public.staff_profiles p
where p.portal_tour_dismissed_at is not null;

drop function public.portal_set_staff_tour_dismissed(uuid, boolean);
alter table public.staff_profiles drop column portal_tour_dismissed_at;

-- ============================================================================
-- 3. Append-only audit log and audit_retention expiry definer
-- ============================================================================

create index audit_log_request_latest_idx on public.audit_log(entity_id, at desc, id desc)
  where entity = 'requests';
create index audit_log_request_actor_latest_idx on public.audit_log(entity_id, at desc, id desc)
  where entity = 'requests' and actor_email is not null and actor_email <> '';
create index audit_log_activity_idx on public.audit_log (at desc, id desc) include (action)
  where action in (
    'auth.sign_in', 'request.create', 'request.status_change', 'request.close',
    'request.call_outcome', 'request.note', 'request.authorized_delete', 'request.retention_delete',
    'request.retention_hold', 'request.workflow_command', 'requests.export', 'requests.print_new',
    'recipients.add', 'recipients.remove', 'recipients.toggle', 'recipients.label_update',
    'staff.invite', 'staff.onboard', 'staff.deactivate', 'staff.role', 'staff.password_reset',
    'staff.tour_restart', 'staff.tour_dismiss', 'staff.tour_complete', 'maintainers.invite',
    'maintainers.cancel', 'maintainers.revoke')
  and (action <> 'request.workflow_command' or detail ->> 'command' in (
      'record_contact_attempt', 'confirm_booking_handoff', 'close_request', 'reopen_request',
      'set_call_again', 'undo_latest_transition', 'classify_legacy_closure'));

create role audit_retention nologin noinherit bypassrls nocreatedb nocreaterole noreplication;
grant audit_retention to current_user with inherit true, set true;
grant usage on schema public to audit_retention;
grant select (at, entity, entity_id), insert, delete on table public.audit_log to audit_retention;
grant select (id, retention_hold_at) on table public.requests to audit_retention;

revoke all on table public.audit_log from public, anon, authenticated, service_role;
grant select, insert on table public.audit_log to service_role;

create function private.portal_delete_expired_audits(
  p_actor_email text,
  p_now timestamptz,
  p_correlation_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_audits integer;
begin
  if p_actor_email is null or pg_catalog.btrim(p_actor_email) = ''
    or p_correlation_id is null
    or p_now is null
    or p_now < pg_catalog.statement_timestamp() - interval '5 minutes'
    or p_now > pg_catalog.statement_timestamp() + interval '5 minutes'
  then
    raise exception 'Audit expiry needs an actor, a correlation id and a current clock'
      using errcode = '22023';
  end if;

  if pg_catalog.row_security_active('public.audit_log')
    or pg_catalog.row_security_active('public.requests')
  then
    raise exception 'Audit expiry must see every audit and request row'
      using errcode = '42501';
  end if;

  delete from public.audit_log as audit
  where audit.at <= p_now - interval '6 years'
    and not (audit.entity = 'requests' and exists (
      select 1 from public.requests as request
      where request.id = audit.entity_id
        and request.retention_hold_at is not null
    ));
  get diagnostics v_audits = row_count;

  if v_audits > 0 then
    insert into public.audit_log (
      actor_email, action, entity, entity_id, source, correlation_id, detail
    ) values (
      p_actor_email, 'audit.retention_delete', 'audit_log', null, 'system',
      p_correlation_id, pg_catalog.jsonb_build_object(
        'policy', 'balanced_v1', 'deleted_count', v_audits,
        'cutoff', p_now - interval '6 years'
      )
    );
  end if;

  return v_audits;
end;
$$;
revoke all on function private.portal_delete_expired_audits(text, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function private.portal_delete_expired_audits(text, timestamptz, uuid)
  to service_role;
grant create on schema private to audit_retention;
alter function private.portal_delete_expired_audits(text, timestamptz, uuid)
  owner to audit_retention;
revoke create on schema private from audit_retention;

-- ============================================================================
-- 4. Patient registry and request links
-- ============================================================================

create table public.patients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  date_of_birth date check (
    date_of_birth >= date '0001-01-01'
    and date_of_birth <= (now() at time zone 'America/New_York')::date
  ),
  phone text check (
    phone = btrim(phone) and char_length(phone) between 1 and 32
    and char_length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 10
  ),
  email text check (
    email = btrim(email) and char_length(email) between 3 and 254
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  archived_at timestamptz,
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid not null,
  search_text text generated always as (
    lower(name || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '') || ' ' ||
      regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'))
  ) stored
);
create index patients_name_id_idx on public.patients ((archived_at is not null), lower(name), id);
create index patients_search_idx on public.patients using gin (search_text extensions.gin_trgm_ops);
create index patients_name_key_idx on public.patients
  using gin (public.portal_name_key(name) extensions.gin_trgm_ops) where archived_at is null;

create table public.patient_request_links (
  request_id uuid primary key references public.requests(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  linked_at timestamptz not null default now(),
  linked_by uuid not null,
  constraint patient_request_links_request_patient_unique unique (request_id, patient_id)
);
create index patient_request_links_patient_idx on public.patient_request_links(patient_id, request_id);

create table public.patient_revisions (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete cascade,
  version bigint not null,
  command text not null check (command in ('create', 'update', 'set_archived', 'link_request', 'unlink_request')),
  before_record jsonb,
  after_record jsonb not null,
  request_id uuid,
  actor_id uuid not null,
  actor_email text not null check (char_length(btrim(actor_email)) between 1 and 254),
  occurred_at timestamptz not null default now(),
  unique (patient_id, version)
);
create index patient_revisions_occurred_idx on public.patient_revisions (occurred_at desc, id desc);

create table public.patient_command_receipts (
  idempotency_key uuid primary key,
  patient_id uuid not null references public.patients(id) on delete cascade,
  actor_id uuid not null,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index patient_command_receipts_patient_idx on public.patient_command_receipts(patient_id);

alter table public.patients enable row level security;
alter table public.patient_request_links enable row level security;
alter table public.patient_revisions enable row level security;
alter table public.patient_command_receipts enable row level security;
revoke all on public.patients, public.patient_request_links, public.patient_revisions,
  public.patient_command_receipts from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.patients to service_role;
grant select, insert, delete on public.patient_request_links to service_role;
grant select, insert on public.patient_revisions, public.patient_command_receipts to service_role;

comment on table public.patients is 'Independent patient identity. Intake, clinical records, and billing remain optional.';
comment on table public.patient_revisions is 'Protected patient change history. Patient values do not enter the general audit detail.';

-- ============================================================================
-- 5. Scheduling configuration, availability, appointments, and coordination
-- ============================================================================

create table public.scheduling_locations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  active boolean not null default true,
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid not null,
  request_location text check (request_location in ('tampa','lutz')),
  street text check (street = btrim(street) and char_length(street) between 1 and 200),
  city text check (city = btrim(city) and char_length(city) between 1 and 120),
  region text check (region = btrim(region) and char_length(region) between 1 and 60),
  postal text check (postal ~ '^[0-9]{5}(-[0-9]{4})?$'),
  maps_query text check (maps_query = btrim(maps_query) and char_length(maps_query) between 1 and 300),
  details_version bigint not null default 1 check (details_version between 1 and 9007199254740991)
);
comment on column public.scheduling_locations.request_location is
  'Intake office (requests.location) this location serves; null keeps it out of request-card availability.';
comment on column public.scheduling_locations.details_version is
  'Name, address, office hours and retirement. Closed days do not move it.';

create table public.scheduling_providers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  active boolean not null default true,
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid not null,
  credentials text check (credentials = btrim(credentials) and char_length(credentials) between 1 and 120),
  bookable boolean not null default true,
  sort_order integer generated by default as identity,
  profile_version bigint not null default 1 check (profile_version between 1 and 9007199254740991),
  hours_version bigint not null default 1 check (hours_version between 1 and 9007199254740991),
  types_version bigint not null default 1 check (types_version between 1 and 9007199254740991)
);
comment on table public.scheduling_providers is
  'Staff-managed scheduling identity and availability; independent of approved public-site provider facts.';
comment on column public.scheduling_providers.bookable is
  'Off hides the provider from booking and from the schedule''s columns; their appointments stay.';
comment on column public.scheduling_providers.sort_order is
  'Column order on the schedule. A new provider takes the next position.';
comment on column public.scheduling_providers.profile_version is
  'Name, credentials, bookable and retirement. Settings checks it before changing them.';
comment on column public.scheduling_providers.hours_version is
  'Moves whenever a provider_hours row of this provider changes, from Settings or the Schedule.';
comment on column public.scheduling_providers.types_version is
  'Moves whenever the appointment types this provider sees change, from either side.';

create table public.appointment_types (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  duration_minutes integer not null check (duration_minutes between 1 and 1440),
  buffer_before_minutes integer not null default 0 check (buffer_before_minutes between 0 and 720),
  buffer_after_minutes integer not null default 0 check (buffer_after_minutes between 0 and 720),
  active boolean not null default true,
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid not null,
  sort_order integer generated by default as identity,
  icon text not null default 'stethoscope' check (icon in (
    'user-plus','history','stethoscope','clipboard-check','syringe','droplet','microscope',
    'pill','activity','file-text')),
  description text check (description = btrim(description) and char_length(description) between 1 and 200),
  archived_at timestamptz,
  constraint appointment_types_archived_inactive check (archived_at is null or not active)
);
comment on column public.appointment_types.sort_order is 'Booking order: staff choose types in this order.';
comment on column public.appointment_types.icon is
  'Lucide icon name drawn on the type''s schedule blocks. Icons, not colors: block color means status.';
comment on column public.appointment_types.archived_at is
  'Set when a type no appointment used is deleted; the row stays so its change history stays.';

create table public.appointment_type_providers (
  appointment_type_id uuid not null references public.appointment_types(id) on delete cascade,
  provider_id uuid not null references public.scheduling_providers(id) on delete cascade,
  primary key (appointment_type_id, provider_id)
);
create index appointment_type_providers_provider_idx on public.appointment_type_providers(provider_id);

create table public.location_hours (
  location_id uuid not null references public.scheduling_locations(id) on delete cascade,
  weekday integer not null check (weekday between 0 and 6),
  open_minute integer not null check (open_minute between 0 and 1439),
  close_minute integer not null check (close_minute between 1 and 1440 and close_minute > open_minute),
  primary key (location_id, weekday)
);

create table public.location_closures (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.scheduling_locations(id) on delete cascade,
  closed_on date not null check (isfinite(closed_on)),
  note text check (note = btrim(note) and char_length(note) between 1 and 120),
  created_at timestamptz not null default now(),
  created_by uuid not null,
  unique (location_id, closed_on)
);

create table public.provider_hours (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.scheduling_providers(id) on delete cascade,
  location_id uuid not null references public.scheduling_locations(id) on delete restrict,
  weekday integer not null check (weekday between 0 and 6),
  open_minute integer not null check (open_minute between 0 and 1439),
  close_minute integer not null check (close_minute between 1 and 1440 and close_minute > open_minute),
  valid_from date not null,
  valid_to date,
  follows_office boolean not null default false,
  check (valid_from >= date '0001-01-01' and isfinite(valid_from)),
  check (valid_to is null or (valid_to >= valid_from and isfinite(valid_to)))
);
create index provider_hours_provider_idx on public.provider_hours(provider_id);
create index provider_hours_location_idx on public.provider_hours(location_id);
comment on column public.provider_hours.follows_office is
  'The row takes its office''s hours for its weekday and moves with them; otherwise its times are the provider''s own.';

create table public.provider_time_exceptions (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.scheduling_providers(id) on delete cascade,
  location_id uuid references public.scheduling_locations(id) on delete restrict,
  kind text not null check (kind in ('available', 'unavailable')),
  starts_at timestamptz not null check (isfinite(starts_at)),
  ends_at timestamptz not null check (isfinite(ends_at) and ends_at > starts_at),
  reason text check (reason in ('personal','conference','holiday')),
  check (kind <> 'available' or location_id is not null),
  constraint provider_time_exceptions_reason_unavailable check (kind = 'unavailable' or reason is null)
);
create index provider_time_exceptions_provider_idx on public.provider_time_exceptions(provider_id, starts_at);
create index provider_time_exceptions_location_idx on public.provider_time_exceptions(location_id);

create table public.scheduling_practice (
  id uuid primary key default '00000000-0000-4000-8000-000000000001'
    constraint scheduling_practice_singleton check (id = '00000000-0000-4000-8000-000000000001'),
  booking_interval_minutes integer not null default 60
    constraint scheduling_practice_booking_interval_valid check (booking_interval_minutes between 15 and 480 and booking_interval_minutes % 15 = 0),
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.scheduling_practice enable row level security;
revoke all on table public.scheduling_practice from public, anon, authenticated;
grant select, insert, update, delete on table public.scheduling_practice to service_role;
insert into public.scheduling_practice default values;

create table public.staff_schedule_preferences (
  staff_user_id uuid primary key references public.staff_profiles(user_id) on delete cascade,
  week_provider_id uuid references public.scheduling_providers(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index staff_schedule_preferences_week_provider_idx
  on public.staff_schedule_preferences(week_provider_id);
alter table public.staff_schedule_preferences enable row level security;
revoke all on table public.staff_schedule_preferences from public, anon, authenticated;
grant select, insert, update, delete on table public.staff_schedule_preferences to service_role;

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete restrict,
  provider_id uuid not null references public.scheduling_providers(id) on delete restrict,
  location_id uuid not null references public.scheduling_locations(id) on delete restrict,
  appointment_type_id uuid not null references public.appointment_types(id) on delete restrict,
  source_request_id uuid,
  starts_at timestamptz not null check (isfinite(starts_at)),
  ends_at timestamptz not null check (isfinite(ends_at) and ends_at > starts_at),
  duration_minutes integer not null check (duration_minutes between 1 and 1440),
  buffer_before_minutes integer not null check (buffer_before_minutes between 0 and 720),
  buffer_after_minutes integer not null check (buffer_after_minutes between 0 and 720),
  reserved_from timestamptz not null check (isfinite(reserved_from)),
  reserved_until timestamptz not null check (isfinite(reserved_until)),
  status text not null default 'scheduled' check (status in ('scheduled', 'checked_in', 'completed', 'no_show', 'cancelled')),
  reason text check (reason = btrim(reason) and char_length(reason) between 1 and 500),
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid not null,
  request_workflow_managed boolean not null default false,
  unique (id, patient_id),
  foreign key (source_request_id, patient_id) references public.patient_request_links(request_id, patient_id)
    on delete set null (source_request_id),
  check (ends_at = starts_at + make_interval(mins => duration_minutes)),
  check (reserved_from = starts_at - make_interval(mins => buffer_before_minutes)),
  check (reserved_until = ends_at + make_interval(mins => buffer_after_minutes)),
  constraint appointments_provider_no_overlap exclude using gist (
    provider_id extensions.gist_uuid_ops with =,
    tstzrange(reserved_from, reserved_until, '[)') with &&
  ) where (status <> 'cancelled'),
  constraint appointments_patient_no_overlap exclude using gist (
    patient_id extensions.gist_uuid_ops with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status <> 'cancelled')
);
create index appointments_provider_start_idx on public.appointments(provider_id, starts_at, id);
create index appointments_patient_start_idx on public.appointments(patient_id, starts_at, id);
create index appointments_location_start_idx on public.appointments(location_id, starts_at, id);
create index appointments_type_idx on public.appointments(appointment_type_id);
create index appointments_source_request_idx on public.appointments(source_request_id, patient_id);
create index appointments_interval_idx on public.appointments using gist(tstzrange(starts_at, ends_at, '[)'));
create unique index appointments_active_request_idx on public.appointments(source_request_id)
  where source_request_id is not null and status <> 'cancelled';
comment on table public.appointments is
  'Patient-owned scheduling records. Provider and patient overlaps are rejected by database constraints.';

create table public.scheduling_changes (
  id uuid primary key default gen_random_uuid(),
  entity text not null check (entity in ('provider','location','appointment_type','appointment','practice')),
  entity_id uuid not null,
  appointment_id uuid references public.appointments(id) on delete cascade,
  provider_id uuid references public.scheduling_providers(id) on delete cascade,
  location_id uuid references public.scheduling_locations(id) on delete cascade,
  appointment_type_id uuid references public.appointment_types(id) on delete cascade,
  version bigint not null check (version between 1 and 9007199254740991),
  command text not null check (command in (
    'save_provider','save_location','save_appointment_type',
    'book','reschedule','cancel','check_in','complete','no_show','undo',
    'add_provider','set_provider_profile','set_provider_weekly_hours','add_time_off','remove_time_off',
    'set_provider_types','reorder_appointment_types','set_appointment_type_active','delete_appointment_type',
    'save_location_details','add_location_closure','remove_location_closure','set_provider_day_hours',
    'set_booking_interval','retire_provider','restore_provider','retire_location','restore_location')),
  before_record jsonb,
  after_record jsonb not null,
  compensates_change_id uuid references public.scheduling_changes(id) on delete cascade,
  actor_id uuid not null,
  actor_email text not null,
  occurred_at timestamptz not null default now(),
  request_id uuid references public.requests(id) on delete set null,
  request_before jsonb,
  request_after_version bigint,
  request_transition_id uuid references public.request_transitions(id) on delete set null,
  unique (entity, entity_id, version),
  unique (compensates_change_id),
  constraint scheduling_changes_check check (
    (entity = 'appointment' and appointment_id is not null and appointment_id = entity_id
      and provider_id is null and location_id is null and appointment_type_id is null)
    or (entity = 'provider' and provider_id is not null and provider_id = entity_id
      and appointment_id is null and location_id is null and appointment_type_id is null)
    or (entity = 'location' and location_id is not null and location_id = entity_id
      and appointment_id is null and provider_id is null and appointment_type_id is null)
    or (entity = 'appointment_type' and appointment_type_id is not null and appointment_type_id = entity_id
      and appointment_id is null and provider_id is null and location_id is null)
    or (entity = 'practice' and appointment_id is null and provider_id is null and location_id is null
      and appointment_type_id is null)
  ),
  constraint scheduling_request_snapshot_check check (
    (request_before is null and request_after_version is null and request_transition_id is null)
    or (request_before is not null and jsonb_typeof(request_before) = 'object' and request_after_version is not null
      and request_after_version between 1 and 9007199254740991
      and request_before ?& array['state','callAgainAt','bookingConfirmedAt','appointmentAt','closedAt',
        'closureReason','closureDisposition','closureProvenance','legacyReviewRequired'])
  )
);
create index scheduling_changes_appointment_idx on public.scheduling_changes(appointment_id);
create index scheduling_changes_provider_idx on public.scheduling_changes(provider_id);
create index scheduling_changes_location_idx on public.scheduling_changes(location_id);
create index scheduling_changes_type_idx on public.scheduling_changes(appointment_type_id);
create index scheduling_changes_request_idx on public.scheduling_changes(request_id) where request_id is not null;
create unique index scheduling_changes_request_transition_idx on public.scheduling_changes(request_transition_id)
  where request_transition_id is not null;
create index scheduling_changes_occurred_idx on public.scheduling_changes (occurred_at desc, id desc)
  include (entity, command, compensates_change_id);

create table public.scheduling_command_receipts (
  idempotency_key uuid primary key,
  change_id uuid not null unique references public.scheduling_changes(id) on delete cascade,
  actor_id uuid not null,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  result jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.scheduling_locations enable row level security;
alter table public.scheduling_providers enable row level security;
alter table public.appointment_types enable row level security;
alter table public.appointment_type_providers enable row level security;
alter table public.location_hours enable row level security;
alter table public.location_closures enable row level security;
alter table public.provider_hours enable row level security;
alter table public.provider_time_exceptions enable row level security;
alter table public.appointments enable row level security;
alter table public.scheduling_changes enable row level security;
alter table public.scheduling_command_receipts enable row level security;
revoke all on public.scheduling_locations, public.scheduling_providers, public.appointment_types,
  public.appointment_type_providers, public.location_hours, public.location_closures,
  public.provider_hours, public.provider_time_exceptions, public.appointments, public.scheduling_changes,
  public.scheduling_command_receipts from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.scheduling_locations, public.scheduling_providers,
  public.appointment_types, public.appointment_type_providers, public.location_hours, public.location_closures,
  public.provider_hours, public.provider_time_exceptions, public.appointments to service_role;
grant select, insert on public.scheduling_changes, public.scheduling_command_receipts to service_role;

create or replace function public.portal_preserve_appointment_patient() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.patient_id is distinct from old.patient_id or new.request_workflow_managed is distinct from old.request_workflow_managed then
    raise exception 'An appointment cannot change patients' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function public.portal_preserve_appointment_patient() from public, anon, authenticated;
grant execute on function public.portal_preserve_appointment_patient() to service_role;
create trigger appointments_preserve_patient before update of patient_id, request_workflow_managed on public.appointments
  for each row execute function public.portal_preserve_appointment_patient();

-- Check at transaction end so older service-only request writers cannot split an active booking.
create function public.portal_check_request_appointment() returns trigger
language plpgsql security invoker set search_path='' as $$
declare v_request_id uuid;
begin
  if tg_table_name='requests' then
    v_request_id:=case when tg_op='DELETE' then old.id else new.id end;
  else
    v_request_id:=case when tg_op='DELETE' then old.source_request_id else new.source_request_id end;
  end if;
  if v_request_id is not null and exists(
    select 1 from public.appointments a join public.requests r on r.id=a.source_request_id
    where a.source_request_id=v_request_id and a.request_workflow_managed and a.status<>'cancelled'
      and (r.status<>'booked' or r.appointment_at is distinct from a.starts_at)
  ) then
    raise exception using errcode='23514',constraint='request_appointment_consistent',
      message='The request and its active appointment must change together';
  end if;
  return null;
end;
$$;
revoke execute on function public.portal_check_request_appointment() from public, anon, authenticated;
grant execute on function public.portal_check_request_appointment() to service_role;
create constraint trigger requests_appointment_consistent after insert or update or delete on public.requests
  deferrable initially deferred for each row execute function public.portal_check_request_appointment();
create constraint trigger appointments_request_consistent after insert or update or delete on public.appointments
  deferrable initially deferred for each row execute function public.portal_check_request_appointment();

-- A provider or type created outside the settings commands (a seed, a fixture) is bookable for
-- every type or by every provider until an admin narrows it, as before eligibility existed.
create function public.portal_default_type_providers_for_provider() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.appointment_type_providers(appointment_type_id,provider_id)
    select t.id,new.id from public.appointment_types t where t.archived_at is null
    on conflict do nothing;
  return null;
end;
$$;
revoke execute on function public.portal_default_type_providers_for_provider() from public, anon, authenticated;
grant execute on function public.portal_default_type_providers_for_provider() to service_role;
create trigger scheduling_providers_default_types after insert on public.scheduling_providers
  for each row execute function public.portal_default_type_providers_for_provider();

create function public.portal_default_type_providers_for_type() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.appointment_type_providers(appointment_type_id,provider_id)
    select new.id,p.id from public.scheduling_providers p
    on conflict do nothing;
  return null;
end;
$$;
revoke execute on function public.portal_default_type_providers_for_type() from public, anon, authenticated;
grant execute on function public.portal_default_type_providers_for_type() to service_role;
create trigger appointment_types_default_providers after insert on public.appointment_types
  for each row execute function public.portal_default_type_providers_for_type();

create function public.portal_bump_provider_hours_version() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare v_provider uuid;
begin
  if tg_op='DELETE' then v_provider:=old.provider_id; else v_provider:=new.provider_id; end if;
  update public.scheduling_providers set hours_version=hours_version+1 where id=v_provider;
  return null;
end;
$$;
revoke execute on function public.portal_bump_provider_hours_version() from public, anon, authenticated;
grant execute on function public.portal_bump_provider_hours_version() to service_role;
create trigger provider_hours_bump_version after insert or update or delete on public.provider_hours
  for each row execute function public.portal_bump_provider_hours_version();

create function public.portal_bump_provider_types_version() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare v_provider uuid;
begin
  if tg_op='DELETE' then v_provider:=old.provider_id; else v_provider:=new.provider_id; end if;
  update public.scheduling_providers set types_version=types_version+1 where id=v_provider;
  return null;
end;
$$;
revoke execute on function public.portal_bump_provider_types_version() from public, anon, authenticated;
grant execute on function public.portal_bump_provider_types_version() to service_role;
create trigger appointment_type_providers_bump_version after insert or update or delete on public.appointment_type_providers
  for each row execute function public.portal_bump_provider_types_version();

-- ============================================================================
-- 6. Patient billing ledger
-- ============================================================================

create table public.patient_billing_accounts (
  patient_id uuid primary key references public.patients(id) on delete restrict,
  currency text not null default 'USD' check (currency = 'USD'),
  balance_cents bigint not null default 0 check (balance_cents between -9007199254740991 and 9007199254740991),
  version bigint not null default 0 check (version between 0 and 9007199254740991),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.patient_billing_entries (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patient_billing_accounts(patient_id) on delete cascade,
  appointment_id uuid,
  kind text not null check (kind in ('charge','payment','refund','adjustment','reversal')),
  amount_cents bigint not null check (amount_cents <> 0 and amount_cents between -9007199254740991 and 9007199254740991),
  resulting_balance_cents bigint not null check (resulting_balance_cents between -9007199254740991 and 9007199254740991),
  version bigint not null check (version between 1 and 9007199254740991),
  description text not null check (description = btrim(description) and char_length(description) between 1 and 500),
  service_date date check (service_date >= date '0001-01-01' and isfinite(service_date)),
  payment_method text check (payment_method in ('cash','check','card','transfer','external','other')),
  external_reference text check (external_reference = btrim(external_reference) and char_length(external_reference) between 1 and 120),
  source_entry_id uuid,
  actor_id uuid not null,
  actor_email text not null,
  occurred_at timestamptz not null default now(),
  unique (id, patient_id),
  unique (patient_id, version),
  foreign key (appointment_id, patient_id) references public.appointments(id, patient_id) on delete restrict,
  foreign key (source_entry_id, patient_id) references public.patient_billing_entries(id, patient_id) on delete cascade,
  check (
    (kind = 'charge' and amount_cents > 0 and service_date is not null and payment_method is null and source_entry_id is null)
    or (kind = 'payment' and amount_cents < 0 and service_date is null and payment_method is not null and source_entry_id is null)
    or (kind = 'refund' and amount_cents > 0 and service_date is null and payment_method is not null and source_entry_id is not null)
    or (kind = 'adjustment' and service_date is null and payment_method is null and source_entry_id is null)
    or (kind = 'reversal' and service_date is null and payment_method is null and external_reference is null and source_entry_id is not null)
  )
);
create index patient_billing_entries_appointment_idx on public.patient_billing_entries(appointment_id, patient_id);
create index patient_billing_entries_source_idx on public.patient_billing_entries(source_entry_id, patient_id);
create unique index patient_billing_entries_one_reversal_idx on public.patient_billing_entries(source_entry_id) where kind = 'reversal';
comment on table public.patient_billing_entries is
  'Optional patient-owned USD ledger. Records transactions already performed elsewhere; it never processes a payment.';

create table public.patient_billing_receipts (
  idempotency_key uuid primary key,
  patient_id uuid not null references public.patient_billing_accounts(patient_id) on delete cascade,
  entry_id uuid not null unique references public.patient_billing_entries(id) on delete cascade,
  actor_id uuid not null,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index patient_billing_receipts_patient_idx on public.patient_billing_receipts(patient_id);

alter table public.patient_billing_accounts enable row level security;
alter table public.patient_billing_entries enable row level security;
alter table public.patient_billing_receipts enable row level security;
revoke all on public.patient_billing_accounts, public.patient_billing_entries, public.patient_billing_receipts
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.patient_billing_accounts to service_role;
grant select, insert on public.patient_billing_entries, public.patient_billing_receipts to service_role;

-- ============================================================================
-- 7. Optional clinical records and signing authority
-- ============================================================================

create table public.clinical_signers (
  user_id uuid primary key references public.staff_profiles(user_id) on delete cascade,
  enabled boolean not null,
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  configured_by uuid not null,
  configured_at timestamptz not null default now()
);

create table public.patient_clinical_records (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete restrict,
  appointment_id uuid,
  record_kind text not null check (record_kind in ('note','document_reference')),
  title text not null check (title = btrim(title) and char_length(title) between 1 and 120),
  service_date date check (service_date >= date '0001-01-01' and isfinite(service_date)),
  note_text text,
  document_source text,
  document_reference text,
  document_sha256 text check (document_sha256 ~ '^[a-f0-9]{64}$'),
  status text not null default 'draft' check (status in ('draft','signed','entered_in_error')),
  amends_id uuid,
  amends_version bigint,
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  author_id uuid not null,
  author_email text not null,
  signed_by uuid,
  signed_by_email text,
  signed_at timestamptz,
  error_reason text check (error_reason = btrim(error_reason) and char_length(error_reason) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  unique (id, patient_id),
  foreign key (appointment_id, patient_id) references public.appointments(id, patient_id) on delete restrict,
  foreign key (amends_id, patient_id) references public.patient_clinical_records(id, patient_id) on delete restrict,
  check ((amends_id is null and amends_version is null) or (amends_id is not null and amends_version is not null and amends_version between 1 and 9007199254740991)),
  check (amends_id is distinct from id),
  check (
    (record_kind = 'note' and note_text is not null and char_length(note_text) <= 20000
      and document_source is null and document_reference is null and document_sha256 is null)
    or (record_kind = 'document_reference' and note_text is null
      and document_source is not null and document_source = btrim(document_source) and char_length(document_source) between 1 and 120
      and document_reference is not null and document_reference = btrim(document_reference) and char_length(document_reference) between 1 and 200)
  ),
  check ((signed_at is null and signed_by is null and signed_by_email is null)
    or (signed_at is not null and signed_by is not null and signed_by_email is not null and signed_by = author_id)),
  check ((status = 'draft' and signed_at is null and error_reason is null)
    or (status = 'signed' and signed_at is not null and error_reason is null and (record_kind <> 'note' or note_text ~ '[^[:space:]]'))
    or (status = 'entered_in_error' and error_reason is not null))
);
create index patient_clinical_records_patient_idx on public.patient_clinical_records(patient_id, created_at desc, id);
create index patient_clinical_records_appointment_idx on public.patient_clinical_records(appointment_id, patient_id);
create index patient_clinical_records_amends_idx on public.patient_clinical_records(amends_id, patient_id);
create unique index patient_clinical_records_one_amendment_idx on public.patient_clinical_records(amends_id)
  where amends_id is not null and status <> 'entered_in_error';

create table public.patient_clinical_revisions (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.patient_clinical_records(id) on delete cascade,
  version bigint not null check (version between 1 and 9007199254740991),
  command text not null check (command in ('create','update_draft','sign','amend','enter_in_error')),
  before_record jsonb,
  after_record jsonb not null,
  actor_id uuid not null,
  actor_email text not null,
  occurred_at timestamptz not null default now(),
  unique (record_id, version)
);

create table public.clinical_command_receipts (
  idempotency_key uuid primary key,
  record_id uuid references public.patient_clinical_records(id) on delete cascade,
  signer_user_id uuid references public.clinical_signers(user_id) on delete cascade,
  actor_id uuid not null,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  command text not null check (command in ('create','update_draft','sign','amend','enter_in_error','set_signer')),
  result jsonb not null,
  created_at timestamptz not null default now(),
  check ((command = 'set_signer' and signer_user_id is not null and record_id is null)
    or (command <> 'set_signer' and record_id is not null and signer_user_id is null))
);
create index clinical_command_receipts_record_idx on public.clinical_command_receipts(record_id);
create index clinical_command_receipts_signer_idx on public.clinical_command_receipts(signer_user_id);

alter table public.clinical_signers enable row level security;
alter table public.patient_clinical_records enable row level security;
alter table public.patient_clinical_revisions enable row level security;
alter table public.clinical_command_receipts enable row level security;
revoke all on public.clinical_signers, public.patient_clinical_records, public.patient_clinical_revisions,
  public.clinical_command_receipts from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.clinical_signers, public.patient_clinical_records to service_role;
grant select, insert on public.patient_clinical_revisions, public.clinical_command_receipts to service_role;

create function public.portal_preserve_clinical_record() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if (new.patient_id,new.appointment_id,new.record_kind,new.amends_id,new.amends_version,new.author_id,new.author_email,new.created_at)
    is distinct from (old.patient_id,old.appointment_id,old.record_kind,old.amends_id,old.amends_version,old.author_id,old.author_email,old.created_at) then
    raise exception using errcode='23514',constraint='clinical_record_ownership_immutable',message='Clinical record ownership cannot change';
  end if;
  if new.version<>old.version+1 or old.status='entered_in_error'
    or (old.status='signed' and (new.status<>'entered_in_error'
      or (new.title,new.service_date,new.note_text,new.document_source,new.document_reference,new.document_sha256,new.signed_by,new.signed_by_email,new.signed_at)
        is distinct from (old.title,old.service_date,old.note_text,old.document_source,old.document_reference,old.document_sha256,old.signed_by,old.signed_by_email,old.signed_at))) then
    raise exception using errcode='23514',constraint='clinical_signed_content_immutable',message='Signed clinical content must be corrected through an amendment';
  end if;
  return new;
end;
$$;
revoke execute on function public.portal_preserve_clinical_record() from public, anon, authenticated;
grant execute on function public.portal_preserve_clinical_record() to service_role;
create trigger patient_clinical_records_preserve before update on public.patient_clinical_records
  for each row execute function public.portal_preserve_clinical_record();

-- ============================================================================
-- 8. Activity log view
-- ============================================================================

create view public.portal_activity_entries with (security_invoker = true) as
select e.source, e.id, e.occurred_at, e.category, e.appointment_action, e.actor_email, e.action,
  e.patient_id, e.request_id, e.provider_id, e.prior_provider_id, e.location_id,
  e.appointment_type_id, e.subject_staff_id, e.recipient_id
from (
  select
    a.action in (
      'auth.sign_in', 'request.create', 'request.status_change', 'request.close',
      'request.call_outcome', 'request.note', 'request.authorized_delete', 'request.retention_delete',
      'request.retention_hold', 'request.workflow_command', 'requests.export', 'requests.print_new',
      'recipients.add', 'recipients.remove', 'recipients.toggle', 'recipients.label_update',
      'staff.invite', 'staff.onboard', 'staff.deactivate', 'staff.role', 'staff.password_reset',
      'staff.tour_restart', 'staff.tour_dismiss', 'staff.tour_complete', 'maintainers.invite',
      'maintainers.cancel', 'maintainers.revoke')
      and (a.action <> 'request.workflow_command' or a.detail ->> 'command' in (
        'record_contact_attempt', 'confirm_booking_handoff', 'close_request', 'reopen_request',
        'set_call_again', 'undo_latest_transition', 'classify_legacy_closure')) as shown,
    'audit'::text as source, a.id, a.at as occurred_at,
    case
      when a.action = 'auth.sign_in' then 'sign_ins'
      when a.action like 'request.%' or a.action = 'requests.print_new' then 'requests'
      else 'settings'
    end as category,
    null::text as appointment_action, a.actor_email, a.action,
    case when a.entity = 'requests' then (select l.patient_id from public.patient_request_links l
      where l.request_id = a.entity_id) end as patient_id,
    case when a.entity = 'requests' then a.entity_id end as request_id,
    null::uuid as provider_id, null::uuid as prior_provider_id, null::uuid as location_id,
    null::uuid as appointment_type_id,
    case when a.entity = 'staff_profiles' then a.entity_id end as subject_staff_id,
    case when a.action like 'recipients.%' then a.entity_id end as recipient_id
  from public.audit_log a
  union all
  -- An undo is shown as the appointment action it undid.
  select
    c.entity <> 'appointment' or c.done in ('book', 'reschedule', 'cancel', 'check_in', 'complete', 'no_show'),
    'scheduling', c.id, c.occurred_at,
    case when c.entity = 'appointment' then 'appointments' else 'schedule' end,
    case c.done when 'book' then 'booked' when 'reschedule' then 'moved' when 'cancel' then 'cancelled'
      when 'check_in' then 'checked_in' when 'no_show' then 'no_show' when 'complete' then 'completed' end,
    c.actor_email, c.command,
    (c.after_record ->> 'patient_id')::uuid,
    c.request_id,
    coalesce(c.provider_id, (c.after_record ->> 'provider_id')::uuid),
    nullif((c.before_record ->> 'provider_id')::uuid, (c.after_record ->> 'provider_id')::uuid),
    coalesce(c.location_id, (c.after_record ->> 'location_id')::uuid),
    coalesce(c.appointment_type_id, (c.after_record ->> 'appointment_type_id')::uuid),
    null, null
  from (
    select s.*, case when s.command = 'undo' then coalesce((select k.command
      from public.scheduling_changes k where k.id = s.compensates_change_id), s.command)
      else s.command end as done
    from public.scheduling_changes s
  ) c
  union all
  select true, 'patient', r.id, r.occurred_at, 'requests', null, r.actor_email, r.command,
    r.patient_id, r.request_id, null, null, null, null, null, null
  from public.patient_revisions r
) e
where e.shown;
revoke all on public.portal_activity_entries from public, anon, authenticated, service_role;
grant select on public.portal_activity_entries to service_role;
