-- Writes everything the former portal holds to a folder, one file for each table and one line for
-- each row, as it stood at a single moment. Freeze it first; the inventory says whether it was.
--
--   mkdir -m 700 export
--   psql "$LEGACY_DATABASE_URL" -v ON_ERROR_STOP=1 -v dir=export -f medplum/importer/legacy/export.sql
--
-- The files hold patients' data. They stay on the encrypted disk of the machine that runs the
-- import and are destroyed when the records custodian says so. Accounts, passwords, sessions and
-- second factors are in none of them.
\set QUIET on
\pset format unaligned
\pset tuples_only on
begin transaction isolation level repeatable read read only;
set local timezone = 'UTC';

\o :dir/inventory.json
select jsonb_build_object(
  'takenAt', now(),
  'frozen', not exists (
    select 1 from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and c.relkind in ('r', 'p')
      and not exists (
        select 1 from pg_catalog.pg_trigger t
        where t.tgrelid = c.oid and t.tgname = 'aaa_moved' and t.tgenabled <> 'D'
      )
  ),
  'tables', (
    select jsonb_object_agg(c.relname, jsonb_build_object(
      'rows', (xpath('/row/n/text()',
        query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')
      ))[1]::text::bigint,
      'columns', (
        select jsonb_agg(a.attname order by a.attname) from pg_catalog.pg_attribute a
        where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      )
    ))
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and c.relkind in ('r', 'p')
  )
);

\o :dir/staff_profiles.ndjson
select to_jsonb(t) from public.staff_profiles t order by id;
\o :dir/staff_tours.ndjson
select to_jsonb(t) from public.staff_tours t order by staff_user_id, tour;
\o :dir/staff_schedule_preferences.ndjson
select to_jsonb(t) from public.staff_schedule_preferences t order by staff_user_id;
\o :dir/portal_release_states.ndjson
select to_jsonb(t) from public.portal_release_states t order by staff_user_id, release_id;
\o :dir/scheduling_practice.ndjson
select to_jsonb(t) from public.scheduling_practice t order by id;
\o :dir/scheduling_locations.ndjson
select to_jsonb(t) from public.scheduling_locations t order by id;
\o :dir/location_hours.ndjson
select to_jsonb(t) from public.location_hours t order by location_id, weekday;
\o :dir/location_closures.ndjson
select to_jsonb(t) from public.location_closures t order by id;
\o :dir/appointment_types.ndjson
select to_jsonb(t) from public.appointment_types t order by id;
\o :dir/scheduling_providers.ndjson
select to_jsonb(t) from public.scheduling_providers t order by id;
\o :dir/appointment_type_providers.ndjson
select to_jsonb(t) from public.appointment_type_providers t order by appointment_type_id, provider_id;
\o :dir/provider_hours.ndjson
select to_jsonb(t) from public.provider_hours t order by id;
\o :dir/provider_time_exceptions.ndjson
select to_jsonb(t) from public.provider_time_exceptions t order by id;
\o :dir/notification_recipients.ndjson
select to_jsonb(t) from public.notification_recipients t order by id;
\o :dir/requests.ndjson
select to_jsonb(t) from public.requests t order by id;
\o :dir/request_transitions.ndjson
select to_jsonb(t) from public.request_transitions t order by id;
\o :dir/request_events.ndjson
select to_jsonb(t) from public.request_events t order by id;
\o :dir/request_command_receipts.ndjson
select to_jsonb(t) from public.request_command_receipts t order by id;
\o :dir/staff_request_receipts.ndjson
select to_jsonb(t) from public.staff_request_receipts t order by idempotency_key;
\o :dir/notification_outbox.ndjson
select to_jsonb(t) from public.notification_outbox t order by id;
\o :dir/patients.ndjson
select to_jsonb(t) from public.patients t order by id;
\o :dir/patient_revisions.ndjson
select to_jsonb(t) from public.patient_revisions t order by id;
\o :dir/patient_request_links.ndjson
select to_jsonb(t) from public.patient_request_links t order by request_id;
\o :dir/patient_command_receipts.ndjson
select to_jsonb(t) from public.patient_command_receipts t order by idempotency_key;
\o :dir/appointments.ndjson
select to_jsonb(t) from public.appointments t order by id;
\o :dir/scheduling_changes.ndjson
select to_jsonb(t) from public.scheduling_changes t order by id;
\o :dir/scheduling_command_receipts.ndjson
select to_jsonb(t) from public.scheduling_command_receipts t order by idempotency_key;
\o :dir/patient_clinical_records.ndjson
select to_jsonb(t) from public.patient_clinical_records t order by id;
\o :dir/patient_clinical_revisions.ndjson
select to_jsonb(t) from public.patient_clinical_revisions t order by id;
\o :dir/clinical_signers.ndjson
select to_jsonb(t) from public.clinical_signers t order by user_id;
\o :dir/clinical_command_receipts.ndjson
select to_jsonb(t) from public.clinical_command_receipts t order by idempotency_key;
\o :dir/patient_billing_accounts.ndjson
select to_jsonb(t) from public.patient_billing_accounts t order by patient_id;
\o :dir/patient_billing_entries.ndjson
select to_jsonb(t) from public.patient_billing_entries t order by id;
\o :dir/patient_billing_receipts.ndjson
select to_jsonb(t) from public.patient_billing_receipts t order by idempotency_key;
\o :dir/audit_log.ndjson
select to_jsonb(t) from public.audit_log t order by id;
\o :dir/analytics_daily.ndjson
select to_jsonb(t) from private.analytics_daily t order by day, event, route_template, locale, device_class;
\o
commit;
