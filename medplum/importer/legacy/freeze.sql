-- Stops every write to the former portal, whoever makes it: the old website, a tab somebody left
-- open, a direct call to its API, and its scheduled jobs. Each table refuses, so nothing that
-- writes through a function with its owner's rights gets past either. Reading goes on.
--
--   psql "$LEGACY_DATABASE_URL" -v ON_ERROR_STOP=1 -f medplum/importer/legacy/freeze.sql
--
-- Creating a trigger waits for the writes that are under way. If one takes too long, this fails
-- without having changed anything and can be run again. unfreeze.sql takes it back.
begin;
set local lock_timeout = '15s';

create or replace function private.refuse_write() returns trigger
language plpgsql set search_path = '' as $refuse$
begin
  raise exception 'This portal is closed for changes while its records are moved'
    using errcode = 'read_only_sql_transaction';
end
$refuse$;

do $freeze$
declare
  place record;
begin
  for place in
    select schemaname, tablename from pg_catalog.pg_tables
    where schemaname in ('public', 'private') order by 1, 2
  loop
    execute format(
      'create or replace trigger aaa_moved before insert or update or delete or truncate on %I.%I '
      'for each statement execute function private.refuse_write()',
      place.schemaname, place.tablename
    );
  end loop;
end
$freeze$;
commit;
