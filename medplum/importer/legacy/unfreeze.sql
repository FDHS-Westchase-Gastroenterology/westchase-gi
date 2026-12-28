-- Lets the former portal take writes again. Only for a move that is given up before anybody has
-- worked in the new one: from then on the two would hold different records.
--
--   psql "$LEGACY_DATABASE_URL" -v ON_ERROR_STOP=1 -f medplum/importer/legacy/unfreeze.sql
begin;
set local lock_timeout = '15s';

do $unfreeze$
declare
  place record;
begin
  for place in
    select n.nspname, c.relname from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where t.tgname = 'aaa_moved' order by 1, 2
  loop
    execute format('drop trigger aaa_moved on %I.%I', place.nspname, place.relname);
  end loop;
end
$unfreeze$;

drop function if exists private.refuse_write();
commit;
