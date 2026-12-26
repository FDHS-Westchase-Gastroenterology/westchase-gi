-- Squashed RPCs for scheduling configuration, settings, booking interval, provider day hours,
-- slot availability, month/week/day schedule views, and appointment commands.

-- The interval the schedule offers openings at; 60 if the practice row is missing.
create function public.portal_booking_interval() returns integer
language sql stable security invoker set search_path = '' as $$
  select coalesce((select booking_interval_minutes from public.scheduling_practice), 60);
$$;
revoke execute on function public.portal_booking_interval() from public, anon, authenticated;
grant execute on function public.portal_booking_interval() to service_role;

-- Proposed schedules and persisted schedules use the same availability decision.
create function public.portal_schedule_allows(
  p_location_id uuid, p_start timestamptz, p_end timestamptz, p_hours jsonb, p_exceptions jsonb
) returns boolean language sql stable security invoker set search_path = '' as $$
  with context as (
    select (p_start at time zone 'America/New_York')::date as practice_day,
      extract(dow from p_start at time zone 'America/New_York')::integer weekday
  ), hours as (
    select * from jsonb_to_recordset(p_hours) as h(
      "locationId" uuid, weekday integer, "openMinute" integer, "closeMinute" integer,
      "validFrom" date, "validTo" date
    )
  ), exceptions as (
    select * from jsonb_to_recordset(p_exceptions) as e(
      "locationId" uuid, kind text, "startsAt" timestamptz, "endsAt" timestamptz
    )
  )
  select coalesce(
    p_start < p_end and isfinite(p_start) and isfinite(p_end)
    and (
      exists(select 1 from hours h cross join context c
        where h."locationId" = p_location_id and h.weekday = c.weekday
        and c.practice_day >= h."validFrom" and (h."validTo" is null or c.practice_day <= h."validTo")
        and p_start >= ((c.practice_day::timestamp + make_interval(mins => h."openMinute")) at time zone 'America/New_York')
        and p_end <= ((c.practice_day::timestamp + make_interval(mins => h."closeMinute")) at time zone 'America/New_York'))
      or exists(select 1 from exceptions e where e.kind = 'available' and e."locationId" = p_location_id
        and e."startsAt" <= p_start and e."endsAt" >= p_end)
    )
    and not exists(select 1 from exceptions e where e.kind = 'unavailable'
      and (e."locationId" is null or e."locationId" = p_location_id)
      and e."startsAt" < p_end and e."endsAt" > p_start), false);
$$;
revoke execute on function public.portal_schedule_allows(p_location_id uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_hours jsonb, p_exceptions jsonb) from public, anon, authenticated;
grant execute on function public.portal_schedule_allows(p_location_id uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_hours jsonb, p_exceptions jsonb) to service_role;

create function public.portal_provider_schedule(p_provider_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('provider', to_jsonb(p),
    'hours', coalesce((select jsonb_agg(jsonb_build_object(
      'locationId', h.location_id, 'weekday', h.weekday, 'openMinute', h.open_minute,
      'closeMinute', h.close_minute, 'validFrom', h.valid_from, 'validTo', h.valid_to)
      order by h.location_id, h.weekday, h.valid_from, h.open_minute, h.id)
      from public.provider_hours h where h.provider_id = p.id), '[]'::jsonb),
    'exceptions', coalesce((select jsonb_agg(jsonb_build_object(
      'locationId', e.location_id, 'kind', e.kind, 'startsAt', e.starts_at, 'endsAt', e.ends_at)
      order by e.starts_at, e.ends_at, e.id)
      from public.provider_time_exceptions e where e.provider_id = p.id), '[]'::jsonb)
  ) from public.scheduling_providers p where p.id = p_provider_id;
$$;
revoke execute on function public.portal_provider_schedule(p_provider_id uuid) from public, anon, authenticated;
grant execute on function public.portal_provider_schedule(p_provider_id uuid) to service_role;

-- Whether a weekly window fits inside the office's hours for that weekday.
create function public.portal_office_hours_allow(
  p_location_id uuid, p_weekday integer, p_open_minute integer, p_close_minute integer
) returns boolean language sql stable security invoker set search_path = '' as $$
  select not exists(select 1 from public.location_hours where location_id=p_location_id)
    or exists(select 1 from public.location_hours where location_id=p_location_id
      and weekday=p_weekday and open_minute<=p_open_minute and close_minute>=p_close_minute);
$$;
revoke execute on function public.portal_office_hours_allow(p_location_id uuid, p_weekday integer, p_open_minute integer, p_close_minute integer) from public, anon, authenticated;
grant execute on function public.portal_office_hours_allow(p_location_id uuid, p_weekday integer, p_open_minute integer, p_close_minute integer) to service_role;

-- A weekly hours list from a settings command: each row on the 15-minute grid, and no two rows
-- on one weekday overlapping, since a provider is in one place at a time.
create function public.portal_settings_hours_valid(p_hours jsonb, p_keys text[])
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare v_item jsonb;
begin
  if jsonb_typeof(p_hours) is distinct from 'array' or jsonb_array_length(p_hours)>50 then return false; end if;
  for v_item in select value from jsonb_array_elements(p_hours) loop
    if jsonb_typeof(v_item) is distinct from 'object' or not (v_item ?& p_keys) or v_item-p_keys<>'{}'::jsonb
      or jsonb_typeof(v_item->'weekday') is distinct from 'number'
      or jsonb_typeof(v_item->'openMinute') is distinct from 'number'
      or jsonb_typeof(v_item->'closeMinute') is distinct from 'number'
      or ('locationId'=any(p_keys) and jsonb_typeof(v_item->'locationId') is distinct from 'string') then
      return false;
    end if;
    if (v_item->>'weekday')::integer not between 0 and 6
      or (v_item->>'openMinute')::integer not between 0 and 1425
      or (v_item->>'closeMinute')::integer not between 15 and 1440
      or (v_item->>'closeMinute')::integer<=(v_item->>'openMinute')::integer
      or (v_item->>'openMinute')::integer%15<>0 or (v_item->>'closeMinute')::integer%15<>0 then
      return false;
    end if;
  end loop;
  return not exists(select 1 from jsonb_array_elements(p_hours) with ordinality a(v,i)
    join jsonb_array_elements(p_hours) with ordinality b(v,j) on a.i<b.j
      and (a.v->>'weekday')::integer=(b.v->>'weekday')::integer
      and (a.v->>'openMinute')::integer<(b.v->>'closeMinute')::integer
      and (b.v->>'openMinute')::integer<(a.v->>'closeMinute')::integer);
end;
$$;
revoke execute on function public.portal_settings_hours_valid(p_hours jsonb, p_keys text[]) from public, anon, authenticated;
grant execute on function public.portal_settings_hours_valid(p_hours jsonb, p_keys text[]) to service_role;

-- A week from a Settings command, each office-hours day given its office's times; null when the
-- week is malformed or a day on office hours shares its weekday or has no office day to follow.
create function public.portal_settings_week(p_hours jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if jsonb_typeof(p_hours) is distinct from 'array' or exists(select 1 from jsonb_array_elements(p_hours) h
      where jsonb_typeof(h->'followsOffice') is distinct from 'boolean') then
    return null;
  end if;
  if not public.portal_settings_hours_valid(p_hours,
      array['locationId','weekday','openMinute','closeMinute','followsOffice']) then
    return null;
  end if;
  if exists(select 1 from jsonb_array_elements(p_hours) h where (h->>'followsOffice')::boolean and (
      exists(select 1 from jsonb_array_elements(p_hours) x where x<>h and x->>'weekday'=h->>'weekday')
      or not exists(select 1 from public.location_hours o where o.location_id=(h->>'locationId')::uuid
        and o.weekday=(h->>'weekday')::integer))) then
    return null;
  end if;
  return coalesce((select jsonb_agg(case when (h->>'followsOffice')::boolean
      then h||jsonb_build_object('openMinute',o.open_minute,'closeMinute',o.close_minute) else h end)
    from jsonb_array_elements(p_hours) h
    left join public.location_hours o on (h->>'followsOffice')::boolean
      and o.location_id=(h->>'locationId')::uuid and o.weekday=(h->>'weekday')::integer),'[]'::jsonb);
end;
$$;
revoke execute on function public.portal_settings_week(p_hours jsonb) from public, anon, authenticated;
grant execute on function public.portal_settings_week(p_hours jsonb) to service_role;

-- Booked appointments as Settings lists them, soonest first.
create function public.portal_settings_conflicts(p_ids uuid[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'version',a.version,'startsAt',a.starts_at,
      'endsAt',a.ends_at,'date',(a.starts_at at time zone 'America/New_York')::date,
      'appointmentType',t.name,'appointmentTypeIcon',t.icon,'locationName',l.name,'providerName',p.name,
      'patientName',pt.name,'patientListName',(regexp_match(pt.name,'(\S+)$'))[1])
      order by a.starts_at,a.id),'[]'::jsonb)
  from public.appointments a join public.appointment_types t on t.id=a.appointment_type_id
  join public.scheduling_locations l on l.id=a.location_id join public.patients pt on pt.id=a.patient_id
  join public.scheduling_providers p on p.id=a.provider_id
  where a.id=any(p_ids);
$$;
revoke execute on function public.portal_settings_conflicts(p_ids uuid[]) from public, anon, authenticated;
grant execute on function public.portal_settings_conflicts(p_ids uuid[]) to service_role;

-- The before and after record a settings command writes to scheduling_changes.
create function public.portal_scheduling_settings_record(p_entity text, p_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case p_entity
    when 'provider' then (select jsonb_build_object('provider',to_jsonb(p),
      'hours',coalesce((select jsonb_agg(jsonb_build_object('id',h.id,
          'locationId',h.location_id,'weekday',h.weekday,'openMinute',h.open_minute,
          'closeMinute',h.close_minute,'validFrom',h.valid_from,'validTo',h.valid_to)
          order by h.location_id,h.weekday,h.valid_from,h.open_minute,h.id)
        from public.provider_hours h where h.provider_id=p.id),'[]'::jsonb),
      'exceptions',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,
          'locationId',e.location_id,'kind',e.kind,'startsAt',e.starts_at,'endsAt',e.ends_at,'reason',e.reason)
          order by e.starts_at,e.ends_at,e.id)
        from public.provider_time_exceptions e where e.provider_id=p.id),'[]'::jsonb),
      'typeIds',coalesce((select jsonb_agg(x.appointment_type_id order by x.appointment_type_id)
        from public.appointment_type_providers x where x.provider_id=p.id),'[]'::jsonb))
      from public.scheduling_providers p where p.id=p_id)
    when 'location' then (select to_jsonb(l)||jsonb_build_object(
      'hours',coalesce((select jsonb_agg(jsonb_build_object('weekday',h.weekday,
          'openMinute',h.open_minute,'closeMinute',h.close_minute) order by h.weekday)
        from public.location_hours h where h.location_id=l.id),'[]'::jsonb),
      'closures',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'closedOn',c.closed_on,'note',c.note)
          order by c.closed_on)
        from public.location_closures c where c.location_id=l.id),'[]'::jsonb))
      from public.scheduling_locations l where l.id=p_id)
    when 'appointment_type' then (select to_jsonb(t)||jsonb_build_object(
      'providerIds',coalesce((select jsonb_agg(x.provider_id order by x.provider_id)
        from public.appointment_type_providers x where x.appointment_type_id=t.id),'[]'::jsonb))
      from public.appointment_types t where t.id=p_id)
  end;
$$;
revoke execute on function public.portal_scheduling_settings_record(p_entity text, p_id uuid) from public, anon, authenticated;
grant execute on function public.portal_scheduling_settings_record(p_entity text, p_id uuid) to service_role;

-- The hours layer of one practice day, per office: weekly windows and available exceptions,
-- less the unavailable ranges that carry no reason. Closures and time off are not applied.
create function public.portal_provider_day_layer(p_provider_id uuid, p_day date)
returns table(location_id uuid, hours tstzmultirange)
language sql stable security invoker set search_path = '' as $$
  with bounds as (
    select p_day::timestamp at time zone 'America/New_York' as day_start,
      (p_day+1)::timestamp at time zone 'America/New_York' as day_end
  ), places as (
    select h.location_id from public.provider_hours h
      where h.provider_id=p_provider_id and h.weekday=extract(dow from p_day)::integer
      and p_day>=h.valid_from and (h.valid_to is null or p_day<=h.valid_to)
    union
    select e.location_id from public.provider_time_exceptions e cross join bounds b
      where e.provider_id=p_provider_id and e.kind='available'
      and e.starts_at<b.day_end and e.ends_at>b.day_start
  )
  select pl.location_id,
    (coalesce((select range_agg(tstzrange(
        (p_day::timestamp+make_interval(mins=>h.open_minute)) at time zone 'America/New_York',
        (p_day::timestamp+make_interval(mins=>h.close_minute)) at time zone 'America/New_York','[)'))
      from public.provider_hours h
      where h.provider_id=p_provider_id and h.location_id=pl.location_id
      and h.weekday=extract(dow from p_day)::integer
      and p_day>=h.valid_from and (h.valid_to is null or p_day<=h.valid_to)),'{}'::tstzmultirange)
    + coalesce((select range_agg(tstzrange(greatest(e.starts_at,b.day_start),least(e.ends_at,b.day_end),'[)'))
      from public.provider_time_exceptions e
      where e.provider_id=p_provider_id and e.kind='available' and e.location_id=pl.location_id
      and e.starts_at<b.day_end and e.ends_at>b.day_start),'{}'::tstzmultirange))
    - coalesce((select range_agg(tstzrange(e.starts_at,e.ends_at,'[)'))
      from public.provider_time_exceptions e
      where e.provider_id=p_provider_id and e.kind='unavailable' and e.reason is null
      and (e.location_id is null or e.location_id=pl.location_id)
      and e.starts_at<b.day_end and e.ends_at>b.day_start),'{}'::tstzmultirange)
  from places pl cross join bounds b;
$$;
revoke execute on function public.portal_provider_day_layer(p_provider_id uuid, p_day date) from public, anon, authenticated;
grant execute on function public.portal_provider_day_layer(p_provider_id uuid, p_day date) to service_role;

-- The hours layer as the windows the sheet edits: minutes from the day's midnight.
create function public.portal_provider_day_windows(p_provider_id uuid, p_day date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('locationId',l.location_id,
      'openMinute',(extract(epoch from (lower(r) at time zone 'America/New_York')-p_day::timestamp)/60)::integer,
      'closeMinute',(extract(epoch from (upper(r) at time zone 'America/New_York')-p_day::timestamp)/60)::integer)
    order by lower(r)),'[]'::jsonb)
  from public.portal_provider_day_layer(p_provider_id,p_day) l cross join lateral unnest(l.hours) r;
$$;
revoke execute on function public.portal_provider_day_windows(p_provider_id uuid, p_day date) from public, anon, authenticated;
grant execute on function public.portal_provider_day_windows(p_provider_id uuid, p_day date) to service_role;

-- The part of a day's hours layer before p_lock, per office, as comparable text.
create function public.portal_provider_day_past(p_provider_id uuid, p_day date, p_lock timestamptz)
returns text language sql stable security invoker set search_path = '' as $$
  select coalesce(string_agg(l.location_id::text||'='||
      (l.hours*tstzmultirange(tstzrange(p_day::timestamp at time zone 'America/New_York',p_lock,'[)')))::text,
      ';' order by l.location_id),'')
  from public.portal_provider_day_layer(p_provider_id,p_day) l
  where not isempty(l.hours*tstzmultirange(tstzrange(p_day::timestamp at time zone 'America/New_York',p_lock,'[)')));
$$;
revoke execute on function public.portal_provider_day_past(p_provider_id uuid, p_day date, p_lock timestamp with time zone) from public, anon, authenticated;
grant execute on function public.portal_provider_day_past(p_provider_id uuid, p_day date, p_lock timestamp with time zone) to service_role;

-- The appointments a change of a provider's hours would strand: booked under the old schedule,
-- not under the new one. Read at the reservation, buffers included, as booking reads it.
create function public.portal_provider_hours_conflicts(
  p_provider_id uuid, p_before jsonb, p_after jsonb, p_from timestamptz
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'version',a.version,'startsAt',a.starts_at,
      'endsAt',a.ends_at,'date',(a.starts_at at time zone 'America/New_York')::date,'status',a.status,
      'appointmentType',t.name,'appointmentTypeIcon',t.icon,'locationName',l.name,'providerName',p.name,
      'patientName',pt.name,'patientListName',(regexp_match(pt.name,'(\S+)$'))[1])
      order by a.starts_at,a.id),'[]'::jsonb)
  from public.appointments a join public.appointment_types t on t.id=a.appointment_type_id
  join public.scheduling_locations l on l.id=a.location_id join public.patients pt on pt.id=a.patient_id
  join public.scheduling_providers p on p.id=a.provider_id
  where a.provider_id=p_provider_id and a.status in ('scheduled','checked_in','completed')
  and a.starts_at>=p_from
  and public.portal_schedule_allows(a.location_id,a.reserved_from,a.reserved_until,p_before->'hours',p_before->'exceptions')
  and not public.portal_schedule_allows(a.location_id,a.reserved_from,a.reserved_until,p_after->'hours',p_after->'exceptions');
$$;
revoke execute on function public.portal_provider_hours_conflicts(p_provider_id uuid, p_before jsonb, p_after jsonb, p_from timestamp with time zone) from public, anon, authenticated;
grant execute on function public.portal_provider_hours_conflicts(p_provider_id uuid, p_before jsonb, p_after jsonb, p_from timestamp with time zone) to service_role;

-- Working time counts bookable providers only, and a closed office day has none.
create or replace function public.portal_schedule_working(
  p_first date, p_last date, p_provider_ids uuid[], p_location_id uuid
) returns table(provider_id uuid, location_id uuid, day date, working tstzmultirange)
language sql stable security invoker set search_path = '' as $$
  with providers as (
    select p.id from public.scheduling_providers p
    where p.active and p.bookable and (p_provider_ids is null or p.id=any(p_provider_ids))
  ), locations as (
    select l.id from public.scheduling_locations l
    where l.active and (p_location_id is null or l.id=p_location_id)
  ), bounds as (
    select p_first::timestamp at time zone 'America/New_York' as range_start,
      (p_last+1)::timestamp at time zone 'America/New_York' as range_end
  ), pairs as (
    select distinct h.provider_id,h.location_id from public.provider_hours h
      join providers p on p.id=h.provider_id join locations l on l.id=h.location_id
    union
    select distinct e.provider_id,e.location_id from public.provider_time_exceptions e
      join providers p on p.id=e.provider_id join locations l on l.id=e.location_id
      cross join bounds b
      where e.kind='available' and e.starts_at<b.range_end and e.ends_at>b.range_start
  ), days as (
    select d::date as day,
      d at time zone 'America/New_York' as day_start,
      (d+interval '1 day') at time zone 'America/New_York' as day_end
    from generate_series(p_first::timestamp,p_last::timestamp,interval '1 day') d
  )
  select pl.provider_id,pl.location_id,dy.day,
    (coalesce((select range_agg(tstzrange(
        (dy.day::timestamp+make_interval(mins=>h.open_minute)) at time zone 'America/New_York',
        (dy.day::timestamp+make_interval(mins=>h.close_minute)) at time zone 'America/New_York','[)'))
      from public.provider_hours h
      where h.provider_id=pl.provider_id and h.location_id=pl.location_id
      and h.weekday=extract(dow from dy.day)::integer
      and dy.day>=h.valid_from and (h.valid_to is null or dy.day<=h.valid_to)),'{}'::tstzmultirange)
    + coalesce((select range_agg(tstzrange(greatest(e.starts_at,dy.day_start),least(e.ends_at,dy.day_end),'[)'))
      from public.provider_time_exceptions e
      where e.provider_id=pl.provider_id and e.kind='available' and e.location_id=pl.location_id
      and e.starts_at<dy.day_end and e.ends_at>dy.day_start),'{}'::tstzmultirange))
    - coalesce((select range_agg(tstzrange(e.starts_at,e.ends_at,'[)'))
      from public.provider_time_exceptions e
      where e.provider_id=pl.provider_id and e.kind='unavailable'
      and (e.location_id is null or e.location_id=pl.location_id)
      and e.starts_at<dy.day_end and e.ends_at>dy.day_start),'{}'::tstzmultirange)
  from pairs pl cross join days dy
  where not exists(select 1 from public.location_closures c
    where c.location_id=pl.location_id and c.closed_on=dy.day);
$$;
revoke execute on function public.portal_schedule_working(p_first date, p_last date, p_provider_ids uuid[], p_location_id uuid) from public, anon, authenticated;
grant execute on function public.portal_schedule_working(p_first date, p_last date, p_provider_ids uuid[], p_location_id uuid) to service_role;

CREATE OR REPLACE FUNCTION public.portal_schedule_greedy_opens(p_first date, p_last date, p_provider_ids uuid[], p_location_id uuid, p_type_id uuid)
 RETURNS TABLE(provider_id uuid, location_id uuid, day date, starts_at timestamp with time zone, ends_at timestamp with time zone, appointment_type_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_now timestamptz := statement_timestamp();
  v_today date := (statement_timestamp() at time zone 'America/New_York')::date;
  v_range_start timestamptz := p_first::timestamp at time zone 'America/New_York';
  v_range_end timestamptz := (p_last+1)::timestamp at time zone 'America/New_York';
  v_row record;
  v_provider uuid;
  v_until timestamptz;
  v_step integer := public.portal_booking_interval();
  v_interval interval := make_interval(mins=>v_step);
  v_reach tstzrange;
begin
  if greatest(p_first,v_today)>p_last then return; end if;
  -- Everything a mark in the asked days can reserve: the longest time before a start and the
  -- longest time after one, over every type. Each mark's own range lies inside it, so a booking
  -- that overlaps a mark overlaps this too, whenever the booking starts and however long it is.
  select tstzrange(v_range_start-make_interval(mins=>max(t.buffer_before_minutes)),
      v_range_end+make_interval(mins=>max(t.duration_minutes+t.buffer_after_minutes)),'[)')
    into v_reach from public.appointment_types t;
  for v_row in
    with providers as (
      select p.id,t.id as type_id,t.duration_minutes,t.buffer_before_minutes,t.buffer_after_minutes
      from public.scheduling_providers p
      cross join lateral (
        select t.id,t.duration_minutes,t.buffer_before_minutes,t.buffer_after_minutes
        from public.appointment_types t
        join public.appointment_type_providers x on x.appointment_type_id=t.id and x.provider_id=p.id
        where (p_type_id is null and t.active) or t.id=p_type_id
        order by t.duration_minutes,t.created_at,t.id limit 1
      ) t
      where p.active and p.bookable and (p_provider_ids is null or p.id=any(p_provider_ids))
    ), locations as (
      select l.id from public.scheduling_locations l
      where l.active and (p_location_id is null or l.id=p_location_id)
    ), located as (
      select distinct h.provider_id,h.location_id from public.provider_hours h
        join providers p on p.id=h.provider_id join locations l on l.id=h.location_id
      union
      select distinct e.provider_id,e.location_id from public.provider_time_exceptions e
        join providers p on p.id=e.provider_id join locations l on l.id=e.location_id
        where e.kind='available' and e.starts_at<v_range_end and e.ends_at>v_range_start
    ), pairs as (
      select x.provider_id,x.location_id,p.type_id,p.duration_minutes,p.buffer_before_minutes,p.buffer_after_minutes
      from located x join providers p on p.id=x.provider_id
    ), days as (
      select d::date as day from generate_series(greatest(p_first,v_today)::timestamp,p_last::timestamp,interval '1 day') d
    ), grid as (
      select dy.day,s.instant,
        count(*) over(partition by dy.day,s.instant at time zone 'America/New_York') as occurrences
      from days dy cross join lateral generate_series(dy.day::timestamp at time zone 'America/New_York',
        ((dy.day+1)::timestamp at time zone 'America/New_York')-interval '1 minute',interval '15 minutes') as s(instant)
    ), ranges as (
      select p.provider_id,p.location_id,p.type_id,p.duration_minutes,g.day,g.instant,
        g.instant-make_interval(mins=>p.buffer_before_minutes) as reserved_from,
        g.instant+make_interval(mins=>p.duration_minutes+p.buffer_after_minutes) as reserved_until
      from pairs p cross join grid g
      where g.occurrences=1 and g.instant>v_now
        and (extract(hour from g.instant at time zone 'America/New_York')::integer*60
          +extract(minute from g.instant at time zone 'America/New_York')::integer)%v_step=0
        and not exists(select 1 from public.location_closures c
          where c.location_id=p.location_id and c.closed_on=g.day)
    ), dated as (
      select r.*,(r.reserved_from at time zone 'America/New_York')::date as start_day from ranges r
    )
    select r.provider_id as slot_provider,r.location_id as slot_location,r.day as slot_day,
      r.instant,r.reserved_from,r.reserved_until,r.type_id as slot_type,r.duration_minutes as slot_duration
    from dated r
    where (
      exists(select 1 from public.provider_hours h
        where h.provider_id=r.provider_id and h.location_id=r.location_id
        and h.weekday=extract(dow from r.start_day)::integer
        and r.start_day>=h.valid_from and (h.valid_to is null or r.start_day<=h.valid_to)
        and r.reserved_from>=((r.start_day::timestamp+make_interval(mins=>h.open_minute)) at time zone 'America/New_York')
        and r.reserved_until<=((r.start_day::timestamp+make_interval(mins=>h.close_minute)) at time zone 'America/New_York'))
      or exists(select 1 from public.provider_time_exceptions e
        where e.provider_id=r.provider_id and e.kind='available' and e.location_id=r.location_id
        and e.starts_at<=r.reserved_from and e.ends_at>=r.reserved_until)
    )
    and not exists(select 1 from public.provider_time_exceptions e
      where e.provider_id=r.provider_id and e.kind='unavailable'
      and (e.location_id is null or e.location_id=r.location_id)
      and e.starts_at<r.reserved_until and e.ends_at>r.reserved_from)
    -- A booked appointment holds only its own time; the next mark after it is free.
    and not exists(select 1 from public.appointments a
      where a.provider_id=r.provider_id and a.status<>'cancelled'
      -- Implied by the overlap below; it lets the planner read these days instead of every booking.
      and tstzrange(a.reserved_from,a.reserved_until,'[)')&&v_reach
      and tstzrange(a.reserved_from,a.reserved_until,'[)')
        &&tstzrange(r.reserved_from,r.reserved_until,'[)'))
    order by r.provider_id,r.instant,r.location_id
  loop
    if v_row.slot_provider is distinct from v_provider then
      v_provider:=v_row.slot_provider;
      v_until:='-infinity'::timestamptz;
    end if;
    -- The same instant at a second location is rejected here: its range starts before v_until.
    -- The next opening is the next mark, or the first mark after the type's time when longer.
    if v_row.reserved_from>=v_until then
      provider_id:=v_row.slot_provider;
      location_id:=v_row.slot_location;
      day:=v_row.slot_day;
      starts_at:=v_row.instant;
      ends_at:=v_row.instant+make_interval(mins=>v_row.slot_duration);
      appointment_type_id:=v_row.slot_type;
      return next;
      v_until:=greatest(v_row.reserved_until,v_row.instant+v_interval);
    end if;
  end loop;
end;
$function$;
revoke execute on function public.portal_schedule_greedy_opens(p_first date, p_last date, p_provider_ids uuid[], p_location_id uuid, p_type_id uuid) from public, anon, authenticated;
grant execute on function public.portal_schedule_greedy_opens(p_first date, p_last date, p_provider_ids uuid[], p_location_id uuid, p_type_id uuid) to service_role;

-- The scheduling configuration RPC keeps its three whole-row saves and hands the Settings
-- window's granular commands, and the extended appointment-type save, to
-- portal_save_scheduling_settings. A provider save keeps each time-off reason, refuses weekly
-- hours outside office hours, and an archived type cannot be saved.
create or replace function public.portal_save_scheduling_config(
  p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_staff public.staff_profiles%rowtype;
  v_receipt public.scheduling_command_receipts%rowtype;
  v_provider public.scheduling_providers%rowtype;
  v_location public.scheduling_locations%rowtype;
  v_type public.appointment_types%rowtype;
  v_kind text;
  v_entity text;
  v_id uuid;
  v_version bigint;
  v_current_version bigint;
  v_name text;
  v_active boolean;
  v_before jsonb;
  v_after jsonb;
  v_hours jsonb;
  v_exceptions jsonb;
  v_item jsonb;
  v_duration integer;
  v_buffer_before integer;
  v_buffer_after integer;
  v_now timestamptz;
  v_change_id uuid;
  v_result jsonb;
  v_reasons jsonb;
begin
  if jsonb_typeof(p_command)='object' and (coalesce(p_command->>'kind','') not in
      ('save_provider','save_location','save_appointment_type')
    or (p_command->>'kind'='save_appointment_type' and p_command ? 'icon')) then
    return public.portal_save_scheduling_settings(p_actor_id,p_idempotency_key,p_fingerprint,p_command);
  end if;
  select * into v_staff from public.staff_profiles
    where user_id = p_actor_id and active and onboarded_at is not null for share;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if v_staff.role <> 'admin' then return jsonb_build_object('ok',false,'code','forbidden'); end if;
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_command) is distinct from 'object' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wgi:scheduling:'||p_idempotency_key::text,0));
  select * into v_receipt from public.scheduling_command_receipts where idempotency_key=p_idempotency_key;
  if found then
    if v_receipt.actor_id<>p_actor_id or v_receipt.fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','idempotency_conflict');
    end if;
    return v_receipt.result;
  end if;
  v_kind:=p_command->>'kind';
  if v_kind is null or v_kind not in ('save_provider','save_location','save_appointment_type')
    or not (p_command ?& array['kind','id','expectedVersion','name','active'])
    or jsonb_typeof(p_command->'name') is distinct from 'string'
    or jsonb_typeof(p_command->'active') is distinct from 'boolean'
    or jsonb_typeof(p_command->'id') not in ('null','string')
    or jsonb_typeof(p_command->'expectedVersion') not in ('null','number') then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  v_id:=(p_command->>'id')::uuid;
  v_version:=(p_command->>'expectedVersion')::bigint;
  v_name:=p_command->>'name';
  v_active:=(p_command->>'active')::boolean;
  if (v_id is null) <> (v_version is null) or v_version not between 1 and 9007199254740991
    or char_length(v_name) not between 1 and 120 or v_name<>btrim(v_name) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if v_kind='save_location' then
    v_entity:='location';
    if p_command-array['kind','id','expectedVersion','name','active']<>'{}'::jsonb then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    if v_id is not null then
      select * into v_location from public.scheduling_locations where id=v_id for update;
      if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
      v_current_version:=v_location.version; v_before:=to_jsonb(v_location);
      if not v_active and exists(select 1 from public.appointments where location_id=v_id
        and status in ('scheduled','checked_in') and ends_at>clock_timestamp()) then
        return jsonb_build_object('ok',false,'code','schedule_in_use');
      end if;
    end if;
  elsif v_kind='save_appointment_type' then
    v_entity:='appointment_type';
    if not (p_command ?& array['durationMinutes','bufferBeforeMinutes','bufferAfterMinutes'])
      or p_command-array['kind','id','expectedVersion','name','active','durationMinutes','bufferBeforeMinutes','bufferAfterMinutes']<>'{}'::jsonb
      or jsonb_typeof(p_command->'durationMinutes') is distinct from 'number'
      or jsonb_typeof(p_command->'bufferBeforeMinutes') is distinct from 'number'
      or jsonb_typeof(p_command->'bufferAfterMinutes') is distinct from 'number' then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_duration:=(p_command->>'durationMinutes')::integer;
    v_buffer_before:=(p_command->>'bufferBeforeMinutes')::integer;
    v_buffer_after:=(p_command->>'bufferAfterMinutes')::integer;
    if v_duration not between 1 and 1440 or v_buffer_before not between 0 and 720
      or v_buffer_after not between 0 and 720 then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    if v_id is not null then
      select * into v_type from public.appointment_types where id=v_id and archived_at is null for update;
      if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
      v_current_version:=v_type.version; v_before:=to_jsonb(v_type);
    end if;
  else
    v_entity:='provider';
    if not (p_command ?& array['hours','exceptions'])
      or p_command-array['kind','id','expectedVersion','name','active','hours','exceptions']<>'{}'::jsonb
      or jsonb_typeof(p_command->'hours') is distinct from 'array'
      or jsonb_typeof(p_command->'exceptions') is distinct from 'array' then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_hours:=p_command->'hours'; v_exceptions:=p_command->'exceptions';
    if jsonb_array_length(v_hours)>100 or jsonb_array_length(v_exceptions)>100 then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    for v_item in select value from jsonb_array_elements(v_hours) loop
      if jsonb_typeof(v_item) is distinct from 'object'
        or not (v_item ?& array['locationId','weekday','openMinute','closeMinute','validFrom','validTo'])
        or v_item-array['locationId','weekday','openMinute','closeMinute','validFrom','validTo']<>'{}'::jsonb
        or jsonb_typeof(v_item->'locationId') is distinct from 'string'
        or jsonb_typeof(v_item->'weekday') is distinct from 'number'
        or jsonb_typeof(v_item->'openMinute') is distinct from 'number'
        or jsonb_typeof(v_item->'closeMinute') is distinct from 'number'
        or jsonb_typeof(v_item->'validFrom') is distinct from 'string'
        or jsonb_typeof(v_item->'validTo') not in ('string','null') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      if (v_item->>'weekday')::integer not between 0 and 6
        or (v_item->>'openMinute')::integer not between 0 and 1439
        or (v_item->>'closeMinute')::integer not between 1 and 1440
        or (v_item->>'closeMinute')::integer <= (v_item->>'openMinute')::integer
        or (v_item->>'validFrom') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or (v_item->>'validFrom')::date < date '0001-01-01'
        or ((v_item->>'validTo') is not null and ((v_item->>'validTo') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          or (v_item->>'validTo')::date < (v_item->>'validFrom')::date)) then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
    end loop;
    for v_item in select value from jsonb_array_elements(v_exceptions) loop
      if jsonb_typeof(v_item) is distinct from 'object'
        or not (v_item ?& array['locationId','kind','startsAt','endsAt'])
        or v_item-array['locationId','kind','startsAt','endsAt']<>'{}'::jsonb
        or jsonb_typeof(v_item->'locationId') not in ('string','null')
        or jsonb_typeof(v_item->'kind') is distinct from 'string'
        or v_item->>'kind' not in ('available','unavailable')
        or jsonb_typeof(v_item->'startsAt') is distinct from 'string'
        or jsonb_typeof(v_item->'endsAt') is distinct from 'string'
        or (v_item->>'startsAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
        or (v_item->>'endsAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
        or (v_item->>'endsAt')::timestamptz <= (v_item->>'startsAt')::timestamptz
        or (v_item->>'kind'='available' and (v_item->>'locationId') is null) then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
    end loop;
    if v_id is not null then
      select * into v_provider from public.scheduling_providers where id=v_id for update;
      if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
      v_current_version:=v_provider.version; v_before:=public.portal_provider_schedule(v_id);
    end if;
    -- Location changes cannot invalidate a concurrently saved provider schedule.
    perform 1 from public.scheduling_locations l where l.id in (
      select (value->>'locationId')::uuid from jsonb_array_elements(v_hours||v_exceptions)
    ) order by l.id for share;
    if exists(select 1 from jsonb_array_elements(v_hours||v_exceptions) item
      where item->>'locationId' is not null and not exists(
        select 1 from public.scheduling_locations where id=(item->>'locationId')::uuid and active)) then
      return jsonb_build_object('ok',false,'code','location_unavailable');
    end if;
    if exists(select 1 from jsonb_array_elements(v_hours) h
      where (h->>'validTo' is null or (h->>'validTo')::date>=(clock_timestamp() at time zone 'America/New_York')::date)
      and not public.portal_office_hours_allow((h->>'locationId')::uuid,(h->>'weekday')::integer,
        (h->>'openMinute')::integer,(h->>'closeMinute')::integer)) then
      return jsonb_build_object('ok',false,'code','outside_office_hours');
    end if;
    if v_id is not null and exists(select 1 from public.appointments a where a.provider_id=v_id
      and a.status in ('scheduled','checked_in') and a.ends_at>clock_timestamp()
      and (not v_active or not public.portal_schedule_allows(a.location_id,a.reserved_from,a.reserved_until,v_hours,v_exceptions))) then
      return jsonb_build_object('ok',false,'code','schedule_in_use');
    end if;
  end if;
  if v_id is not null and v_current_version<>v_version then
    return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_current_version);
  end if;
  v_now:=clock_timestamp();
  if v_kind='save_location' then
    if v_id is null then
      insert into public.scheduling_locations(name,active,created_by,updated_by,created_at,updated_at)
        values(v_name,v_active,p_actor_id,p_actor_id,v_now,v_now) returning * into v_location;
    else
      update public.scheduling_locations set name=v_name,active=v_active,version=version+1,
        updated_by=p_actor_id,updated_at=v_now where id=v_id returning * into v_location;
    end if;
    v_id:=v_location.id; v_version:=v_location.version; v_after:=to_jsonb(v_location);
  elsif v_kind='save_appointment_type' then
    if v_id is null then
      insert into public.appointment_types(name,active,duration_minutes,buffer_before_minutes,buffer_after_minutes,
        created_by,updated_by,created_at,updated_at)
        values(v_name,v_active,v_duration,v_buffer_before,v_buffer_after,p_actor_id,p_actor_id,v_now,v_now) returning * into v_type;
    else
      update public.appointment_types set name=v_name,active=v_active,duration_minutes=v_duration,
        buffer_before_minutes=v_buffer_before,buffer_after_minutes=v_buffer_after,version=version+1,
        updated_by=p_actor_id,updated_at=v_now where id=v_id returning * into v_type;
    end if;
    v_id:=v_type.id; v_version:=v_type.version; v_after:=to_jsonb(v_type);
  else
    if v_id is null then
      insert into public.scheduling_providers(name,active,created_by,updated_by,created_at,updated_at)
        values(v_name,v_active,p_actor_id,p_actor_id,v_now,v_now) returning * into v_provider;
    else
      update public.scheduling_providers set name=v_name,active=v_active,version=version+1,
        updated_by=p_actor_id,updated_at=v_now where id=v_id returning * into v_provider;
    end if;
    v_id:=v_provider.id; v_version:=v_provider.version;
    -- This save carries no reasons: an unchanged time-off range keeps the one it had.
    select jsonb_agg(jsonb_build_object('locationId',location_id,'startsAt',starts_at,'endsAt',ends_at,'reason',reason))
      into v_reasons from public.provider_time_exceptions where provider_id=v_id and reason is not null;
    delete from public.provider_hours where provider_id=v_id;
    delete from public.provider_time_exceptions where provider_id=v_id;
    insert into public.provider_hours(provider_id,location_id,weekday,open_minute,close_minute,valid_from,valid_to)
      select v_id,(h->>'locationId')::uuid,(h->>'weekday')::integer,(h->>'openMinute')::integer,
        (h->>'closeMinute')::integer,(h->>'validFrom')::date,(h->>'validTo')::date from jsonb_array_elements(v_hours) h;
    insert into public.provider_time_exceptions(provider_id,location_id,kind,starts_at,ends_at,reason)
      select v_id,(e->>'locationId')::uuid,e->>'kind',(e->>'startsAt')::timestamptz,(e->>'endsAt')::timestamptz,
        case when e->>'kind'='unavailable' then (select r->>'reason' from jsonb_array_elements(v_reasons) r
          where (r->>'locationId') is not distinct from (e->>'locationId')
          and (r->>'startsAt')::timestamptz=(e->>'startsAt')::timestamptz
          and (r->>'endsAt')::timestamptz=(e->>'endsAt')::timestamptz limit 1) end
      from jsonb_array_elements(v_exceptions) e;
    v_after:=public.portal_provider_schedule(v_id);
  end if;
  insert into public.scheduling_changes(entity,entity_id,provider_id,location_id,appointment_type_id,
    version,command,before_record,after_record,actor_id,actor_email,occurred_at)
    values(v_entity,v_id,case when v_entity='provider' then v_id end,case when v_entity='location' then v_id end,
      case when v_entity='appointment_type' then v_id end,v_version,v_kind,v_before,v_after,p_actor_id,v_staff.email,v_now)
    returning id into v_change_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
    values(v_staff.email,'scheduling.'||v_kind,'scheduling',v_id,'staff',p_idempotency_key,
      jsonb_build_object('entity',v_entity,'version',v_version),v_now);
  v_result:=jsonb_build_object('ok',true,'entity',v_entity,'id',v_id,'version',v_version);
  insert into public.scheduling_command_receipts(idempotency_key,change_id,actor_id,fingerprint,result,created_at)
    values(p_idempotency_key,v_change_id,p_actor_id,p_fingerprint,v_result,v_now);
  return v_result;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format
  or numeric_value_out_of_range then
  return jsonb_build_object('ok',false,'code','invalid_command');
end;
$$;
revoke execute on function public.portal_save_scheduling_config(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) from public, anon, authenticated;
grant execute on function public.portal_save_scheduling_config(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) to service_role;

-- The Settings window's granular commands. Each is admin-only and idempotent by key, checks the
-- version of the part it changes, moves the row's history counter, and writes a
-- scheduling_changes row with the before and after records. A command that would leave booked
-- appointments outside a provider's hours answers schedule_in_use with them unless keepBooked;
-- add_time_off and add_location_closure always go through and return what they cover.
create or replace function public.portal_save_scheduling_settings(
  p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_staff public.staff_profiles%rowtype;
  v_receipt public.scheduling_command_receipts%rowtype;
  v_provider public.scheduling_providers%rowtype;
  v_location public.scheduling_locations%rowtype;
  v_type public.appointment_types%rowtype;
  v_kind text;
  v_entity text;
  v_id uuid;
  v_version bigint;
  v_aspect bigint;
  v_name text;
  v_text text;
  v_before jsonb;
  v_after jsonb;
  v_hours jsonb;
  v_new_hours jsonb;
  v_ids uuid[];
  v_dry_run boolean:=false;
  v_keep boolean:=false;
  v_conflicts jsonb;
  v_adjusted jsonb;
  v_cascade jsonb;
  v_provider_before jsonb;
  v_schedule jsonb;
  v_peer record;
  v_from timestamptz;
  v_until timestamptz;
  v_first date;
  v_last date;
  v_starts_on date;
  v_position integer;
  v_count integer;
  v_target_id uuid;
  v_today date:=(statement_timestamp() at time zone 'America/New_York')::date;
  v_now timestamptz;
  v_change_id uuid;
  v_result jsonb;
begin
  select * into v_staff from public.staff_profiles
    where user_id=p_actor_id and active and onboarded_at is not null for share;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if v_staff.role<>'admin' then return jsonb_build_object('ok',false,'code','forbidden'); end if;
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_command) is distinct from 'object' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wgi:scheduling:'||p_idempotency_key::text,0));
  select * into v_receipt from public.scheduling_command_receipts where idempotency_key=p_idempotency_key;
  if found then
    if v_receipt.actor_id<>p_actor_id or v_receipt.fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','idempotency_conflict');
    end if;
    return v_receipt.result;
  end if;

  v_kind:=p_command->>'kind';
  if v_kind is null or v_kind not in ('add_provider','set_provider_profile','retire_provider',
    'restore_provider','set_provider_weekly_hours','add_time_off','remove_time_off','set_provider_types',
    'save_appointment_type','reorder_appointment_types','set_appointment_type_active',
    'delete_appointment_type','save_location_details','retire_location','restore_location',
    'add_location_closure','remove_location_closure') then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  -- Every command but add_provider names an entity. Time off and closed days are rows of their
  -- own, so they carry no version; every other command carries the version of what it changes,
  -- and a new appointment type sends null for both.
  if v_kind<>'add_provider' then
    if not (p_command ? 'id') or jsonb_typeof(p_command->'id') not in ('string','null') then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_id:=(p_command->>'id')::uuid;
    if v_kind in ('add_time_off','remove_time_off','add_location_closure','remove_location_closure') then
      if v_id is null or p_command ? 'expectedVersion' then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
    else
      if not (p_command ? 'expectedVersion')
        or jsonb_typeof(p_command->'expectedVersion') not in ('number','null') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_version:=(p_command->>'expectedVersion')::bigint;
      if (v_id is null)<>(v_version is null) or v_version not between 1 and 9007199254740991
        or (v_id is null and v_kind<>'save_appointment_type') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
    end if;
  end if;
  v_now:=clock_timestamp();

  if v_kind in ('add_provider','set_provider_profile','retire_provider','restore_provider',
    'set_provider_weekly_hours','add_time_off','remove_time_off','set_provider_types') then
    v_entity:='provider';
  elsif v_kind in ('save_location_details','retire_location','restore_location',
    'add_location_closure','remove_location_closure') then
    v_entity:='location';
  else
    v_entity:='appointment_type';
  end if;

  ------------------------------------------------------------------ providers
  if v_kind='add_provider' then
    if p_command-array['kind','name','credentials','hours']<>'{}'::jsonb
      or not (p_command ?& array['name','credentials','hours'])
      or jsonb_typeof(p_command->'name') is distinct from 'string'
      or jsonb_typeof(p_command->'credentials') not in ('string','null')
      or public.portal_settings_week(p_command->'hours') is null then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_name:=p_command->>'name'; v_text:=p_command->>'credentials'; v_hours:=p_command->'hours';
    if char_length(v_name) not between 1 and 120 or v_name<>btrim(v_name)
      or (v_text is not null and (char_length(v_text) not between 1 and 120 or v_text<>btrim(v_text))) then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    perform 1 from public.scheduling_locations l where l.id in (
      select (value->>'locationId')::uuid from jsonb_array_elements(v_hours)) order by l.id for share;
    if exists(select 1 from jsonb_array_elements(v_hours) h where not exists(
      select 1 from public.scheduling_locations where id=(h->>'locationId')::uuid and active)) then
      return jsonb_build_object('ok',false,'code','location_unavailable');
    end if;
    v_hours:=public.portal_settings_week(v_hours);
    if exists(select 1 from jsonb_array_elements(v_hours) h where not public.portal_office_hours_allow(
      (h->>'locationId')::uuid,(h->>'weekday')::integer,(h->>'openMinute')::integer,(h->>'closeMinute')::integer)) then
      return jsonb_build_object('ok',false,'code','outside_office_hours');
    end if;
    insert into public.scheduling_providers(name,credentials,active,bookable,created_by,updated_by,created_at,updated_at)
      values(v_name,v_text,true,true,p_actor_id,p_actor_id,v_now,v_now) returning * into v_provider;
    v_id:=v_provider.id;
    insert into public.provider_hours(provider_id,location_id,weekday,open_minute,close_minute,valid_from,valid_to,
        follows_office)
      select v_id,(h->>'locationId')::uuid,(h->>'weekday')::integer,(h->>'openMinute')::integer,
        (h->>'closeMinute')::integer,v_today,null,(h->>'followsOffice')::boolean from jsonb_array_elements(v_hours) h;
    select * into v_provider from public.scheduling_providers where id=v_id;
    v_version:=v_provider.version;
    v_aspect:=v_provider.profile_version;

  elsif v_entity='provider' then
    select * into v_provider from public.scheduling_providers where id=v_id for update;
    if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
    v_before:=public.portal_scheduling_settings_record('provider',v_id);

    if v_kind='set_provider_profile' then
      if p_command-array['kind','id','expectedVersion','name','credentials','bookable']<>'{}'::jsonb
        or not (p_command ?& array['name','credentials','bookable'])
        or jsonb_typeof(p_command->'name') is distinct from 'string'
        or jsonb_typeof(p_command->'credentials') not in ('string','null')
        or jsonb_typeof(p_command->'bookable') is distinct from 'boolean' then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_name:=p_command->>'name'; v_text:=p_command->>'credentials';
      if char_length(v_name) not between 1 and 120 or v_name<>btrim(v_name)
        or (v_text is not null and (char_length(v_text) not between 1 and 120 or v_text<>btrim(v_text))) then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      if v_provider.profile_version<>v_version then
        return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_provider.profile_version);
      end if;
      -- Turning bookability off keeps every appointment.
      update public.scheduling_providers set name=v_name,credentials=v_text,
        bookable=(p_command->>'bookable')::boolean,profile_version=profile_version+1,
        version=version+1,updated_by=p_actor_id,updated_at=v_now where id=v_id returning * into v_provider;
      v_aspect:=v_provider.profile_version;

    elsif v_kind in ('retire_provider','restore_provider') then
      if p_command-array['kind','id','expectedVersion']<>'{}'::jsonb then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      if v_provider.profile_version<>v_version then
        return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_provider.profile_version);
      end if;
      if v_kind='retire_provider' then
        -- A retired provider leaves the schedule, so nothing can still be booked with them.
        select array_agg(a.id) into v_ids from public.appointments a
          where a.provider_id=v_id and a.status in ('scheduled','checked_in') and a.ends_at>v_now;
        if v_ids is not null then
          return jsonb_build_object('ok',false,'code','schedule_in_use',
            'conflicts',public.portal_settings_conflicts(v_ids));
        end if;
      end if;
      -- Their hours, time off and types stay, so a restore puts them back as they were.
      update public.scheduling_providers set active=(v_kind='restore_provider'),
        profile_version=profile_version+1,version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_provider;
      v_aspect:=v_provider.profile_version;

    elsif v_kind='set_provider_weekly_hours' then
      if p_command-array['kind','id','expectedVersion','startsOn','hours','keepBooked','dryRun']<>'{}'::jsonb
        or not (p_command ?& array['startsOn','hours','keepBooked','dryRun'])
        or jsonb_typeof(p_command->'startsOn') is distinct from 'string'
        or (p_command->>'startsOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or jsonb_typeof(p_command->'keepBooked') is distinct from 'boolean'
        or jsonb_typeof(p_command->'dryRun') is distinct from 'boolean'
        or public.portal_settings_week(p_command->'hours') is null then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_hours:=p_command->'hours';
      v_starts_on:=(p_command->>'startsOn')::date;
      v_keep:=(p_command->>'keepBooked')::boolean;
      v_dry_run:=(p_command->>'dryRun')::boolean;
      if v_starts_on<v_today or v_starts_on>v_today+366 then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      if v_provider.hours_version<>v_version then
        return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_provider.hours_version);
      end if;
      perform 1 from public.scheduling_locations l where l.id in (
        select (value->>'locationId')::uuid from jsonb_array_elements(v_hours)) order by l.id for share;
      if exists(select 1 from jsonb_array_elements(v_hours) h where not exists(
        select 1 from public.scheduling_locations where id=(h->>'locationId')::uuid and active)) then
        return jsonb_build_object('ok',false,'code','location_unavailable');
      end if;
      -- Office-hours days take the office's times as they are now, under the lock.
      v_hours:=public.portal_settings_week(v_hours);
      if exists(select 1 from jsonb_array_elements(v_hours) h where not public.portal_office_hours_allow(
        (h->>'locationId')::uuid,(h->>'weekday')::integer,(h->>'openMinute')::integer,(h->>'closeMinute')::integer)) then
        return jsonb_build_object('ok',false,'code','outside_office_hours');
      end if;
      -- The week sent applies from startsOn. Rows that began earlier end the day before, so the
      -- days before keep the hours they had; rows that begin on startsOn or later are replaced.
      select coalesce(jsonb_agg(jsonb_build_object('locationId',h.location_id,'weekday',h.weekday,
          'openMinute',h.open_minute,'closeMinute',h.close_minute,'validFrom',h.valid_from,
          'validTo',case when h.valid_to is null or h.valid_to>=v_starts_on then v_starts_on-1 else h.valid_to end)),
          '[]'::jsonb)
        into v_new_hours from public.provider_hours h where h.provider_id=v_id and h.valid_from<v_starts_on;
      v_new_hours:=v_new_hours||coalesce((select jsonb_agg(h||jsonb_build_object('validFrom',v_starts_on,'validTo',null))
        from jsonb_array_elements(v_hours) h),'[]'::jsonb);
      v_conflicts:=public.portal_provider_hours_conflicts(v_id,v_before,
        jsonb_build_object('hours',v_new_hours,'exceptions',v_before->'exceptions'),
        greatest(v_now,v_starts_on::timestamp at time zone 'America/New_York'));
      if v_dry_run then
        return jsonb_build_object('ok',true,'dryRun',true,'entity','provider','id',v_id,
          'version',v_provider.hours_version,'conflicts',v_conflicts);
      end if;
      if jsonb_array_length(v_conflicts)>0 and not v_keep then
        return jsonb_build_object('ok',false,'code','schedule_in_use','conflicts',v_conflicts);
      end if;
      update public.provider_hours set valid_to=v_starts_on-1
        where provider_id=v_id and valid_from<v_starts_on and (valid_to is null or valid_to>=v_starts_on);
      delete from public.provider_hours where provider_id=v_id and valid_from>=v_starts_on;
      insert into public.provider_hours(provider_id,location_id,weekday,open_minute,close_minute,valid_from,valid_to,
          follows_office)
        select v_id,(h->>'locationId')::uuid,(h->>'weekday')::integer,(h->>'openMinute')::integer,
          (h->>'closeMinute')::integer,v_starts_on,null,(h->>'followsOffice')::boolean
        from jsonb_array_elements(v_hours) h;
      -- A week that matches the one ending the day before carries it on instead of starting anew.
      if exists(select 1 from public.provider_hours where provider_id=v_id and valid_to=v_starts_on-1)
        and (select jsonb_agg(jsonb_build_array(h.location_id,h.weekday,h.open_minute,h.close_minute,h.follows_office)
              order by h.location_id,h.weekday,h.open_minute,h.close_minute)
            from public.provider_hours h where h.provider_id=v_id and h.valid_to=v_starts_on-1)
          is not distinct from
            (select jsonb_agg(jsonb_build_array(h.location_id,h.weekday,h.open_minute,h.close_minute,h.follows_office)
              order by h.location_id,h.weekday,h.open_minute,h.close_minute)
            from public.provider_hours h where h.provider_id=v_id and h.valid_from=v_starts_on) then
        delete from public.provider_hours where provider_id=v_id and valid_from=v_starts_on;
        update public.provider_hours set valid_to=null where provider_id=v_id and valid_to=v_starts_on-1;
      end if;
      update public.scheduling_providers set version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_provider;
      v_aspect:=v_provider.hours_version;
      if jsonb_array_length(v_conflicts)=0 then v_conflicts:=null; end if;

    elsif v_kind='add_time_off' then
      if p_command-array['kind','id','startsOn','endsOn','allDay','startMinute','endMinute','reason','dryRun']<>'{}'::jsonb
        or not (p_command ?& array['startsOn','endsOn','allDay','startMinute','endMinute','reason','dryRun'])
        or jsonb_typeof(p_command->'startsOn') is distinct from 'string'
        or jsonb_typeof(p_command->'endsOn') is distinct from 'string'
        or (p_command->>'startsOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or (p_command->>'endsOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or jsonb_typeof(p_command->'allDay') is distinct from 'boolean'
        or jsonb_typeof(p_command->'dryRun') is distinct from 'boolean'
        or jsonb_typeof(p_command->'reason') is distinct from 'string'
        or p_command->>'reason' not in ('personal','conference','holiday') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_first:=(p_command->>'startsOn')::date; v_last:=(p_command->>'endsOn')::date;
      v_dry_run:=(p_command->>'dryRun')::boolean;
      if v_first<v_today or v_last<v_first or v_last-v_first>366 then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      if (p_command->>'allDay')::boolean then
        if jsonb_typeof(p_command->'startMinute')<>'null' or jsonb_typeof(p_command->'endMinute')<>'null' then
          return jsonb_build_object('ok',false,'code','invalid_command');
        end if;
        v_from:=v_first::timestamp at time zone 'America/New_York';
        v_until:=(v_last+1)::timestamp at time zone 'America/New_York';
      else
        -- Part of a day is one day: the minutes run from that day's midnight.
        if v_first<>v_last or jsonb_typeof(p_command->'startMinute') is distinct from 'number'
          or jsonb_typeof(p_command->'endMinute') is distinct from 'number'
          or (p_command->>'startMinute')::integer not between 0 and 1425
          or (p_command->>'endMinute')::integer not between 15 and 1440
          or (p_command->>'endMinute')::integer<=(p_command->>'startMinute')::integer
          or (p_command->>'startMinute')::integer%15<>0 or (p_command->>'endMinute')::integer%15<>0 then
          return jsonb_build_object('ok',false,'code','invalid_command');
        end if;
        v_from:=(v_first::timestamp+make_interval(mins=>(p_command->>'startMinute')::integer)) at time zone 'America/New_York';
        v_until:=(v_first::timestamp+make_interval(mins=>(p_command->>'endMinute')::integer)) at time zone 'America/New_York';
      end if;
      -- Time off never cancels an appointment: the covered ones are returned to be rebooked.
      select array_agg(a.id) into v_ids from public.appointments a
        where a.provider_id=v_id and a.status in ('scheduled','checked_in')
        and a.starts_at<v_until and a.ends_at>v_from;
      v_conflicts:=public.portal_settings_conflicts(coalesce(v_ids,'{}'));
      if v_dry_run then
        return jsonb_build_object('ok',true,'dryRun',true,'entity','provider','id',v_id,
          'version',v_provider.version,'conflicts',v_conflicts);
      end if;
      insert into public.provider_time_exceptions(provider_id,location_id,kind,starts_at,ends_at,reason)
        values(v_id,null,'unavailable',v_from,v_until,p_command->>'reason');
      update public.scheduling_providers set version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_provider;
      v_aspect:=v_provider.version;

    elsif v_kind='remove_time_off' then
      if p_command-array['kind','id','timeOffId']<>'{}'::jsonb
        or jsonb_typeof(p_command->'timeOffId') is distinct from 'string' then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_target_id:=(p_command->>'timeOffId')::uuid;
      delete from public.provider_time_exceptions
        where id=v_target_id and provider_id=v_id and kind='unavailable' and reason is not null;
      if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
      update public.scheduling_providers set version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_provider;
      v_aspect:=v_provider.version;

    else -- set_provider_types
      if p_command-array['kind','id','expectedVersion','typeIds']<>'{}'::jsonb
        or jsonb_typeof(p_command->'typeIds') is distinct from 'array'
        or jsonb_array_length(p_command->'typeIds')>100
        or exists(select 1 from jsonb_array_elements(p_command->'typeIds') x where jsonb_typeof(x) is distinct from 'string') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      select coalesce(array_agg(distinct x::uuid),'{}') into v_ids from jsonb_array_elements_text(p_command->'typeIds') x;
      if v_provider.types_version<>v_version then
        return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_provider.types_version);
      end if;
      if (select count(*) from public.appointment_types where id=any(v_ids) and archived_at is null)<>cardinality(v_ids) then
        return jsonb_build_object('ok',false,'code','not_found');
      end if;
      delete from public.appointment_type_providers x where x.provider_id=v_id
        and x.appointment_type_id<>all(v_ids);
      insert into public.appointment_type_providers(appointment_type_id,provider_id)
        select t,v_id from unnest(v_ids) t on conflict do nothing;
      update public.scheduling_providers set version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_provider;
      v_aspect:=v_provider.types_version;
    end if;
    v_version:=v_provider.version;

  ------------------------------------------------------------------ appointment types
  elsif v_entity='appointment_type' then
    if v_kind='save_appointment_type' then
      if p_command-array['kind','id','expectedVersion','name','durationMinutes','bufferBeforeMinutes',
          'bufferAfterMinutes','icon','description','providerIds']<>'{}'::jsonb
        or not (p_command ?& array['name','durationMinutes','bufferBeforeMinutes','bufferAfterMinutes',
          'icon','description','providerIds'])
        or jsonb_typeof(p_command->'name') is distinct from 'string'
        or jsonb_typeof(p_command->'durationMinutes') is distinct from 'number'
        or jsonb_typeof(p_command->'bufferBeforeMinutes') is distinct from 'number'
        or jsonb_typeof(p_command->'bufferAfterMinutes') is distinct from 'number'
        or jsonb_typeof(p_command->'icon') is distinct from 'string'
        or jsonb_typeof(p_command->'description') not in ('string','null')
        or jsonb_typeof(p_command->'providerIds') is distinct from 'array'
        or jsonb_array_length(p_command->'providerIds')>100
        or exists(select 1 from jsonb_array_elements(p_command->'providerIds') x where jsonb_typeof(x) is distinct from 'string') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_name:=p_command->>'name'; v_text:=p_command->>'description';
      if char_length(v_name) not between 1 and 120 or v_name<>btrim(v_name)
        or (v_text is not null and (char_length(v_text) not between 1 and 200 or v_text<>btrim(v_text)))
        or (p_command->>'durationMinutes')::integer not between 1 and 1440
        or (p_command->>'bufferBeforeMinutes')::integer not between 0 and 720
        or (p_command->>'bufferAfterMinutes')::integer not between 0 and 720
        or p_command->>'icon' not in ('user-plus','history','stethoscope','clipboard-check','syringe',
          'droplet','microscope','pill','activity','file-text') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      select coalesce(array_agg(distinct x::uuid),'{}') into v_ids from jsonb_array_elements_text(p_command->'providerIds') x;
      -- Providers first, in id order: booking locks the provider before the type.
      perform 1 from public.scheduling_providers where id=any(v_ids) order by id for update;
      if (select count(*) from public.scheduling_providers where id=any(v_ids))<>cardinality(v_ids) then
        return jsonb_build_object('ok',false,'code','not_found');
      end if;
      if v_id is null then
        insert into public.appointment_types(name,active,duration_minutes,buffer_before_minutes,buffer_after_minutes,
          icon,description,created_by,updated_by,created_at,updated_at)
          values(v_name,true,(p_command->>'durationMinutes')::integer,(p_command->>'bufferBeforeMinutes')::integer,
            (p_command->>'bufferAfterMinutes')::integer,p_command->>'icon',v_text,p_actor_id,p_actor_id,v_now,v_now)
          returning * into v_type;
        v_id:=v_type.id;
      else
        select * into v_type from public.appointment_types where id=v_id and archived_at is null for update;
        if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
        if v_type.version<>v_version then
          return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_type.version);
        end if;
        v_before:=public.portal_scheduling_settings_record('appointment_type',v_id);
        update public.appointment_types set name=v_name,duration_minutes=(p_command->>'durationMinutes')::integer,
          buffer_before_minutes=(p_command->>'bufferBeforeMinutes')::integer,
          buffer_after_minutes=(p_command->>'bufferAfterMinutes')::integer,icon=p_command->>'icon',
          description=v_text,version=version+1,updated_by=p_actor_id,updated_at=v_now
          where id=v_id returning * into v_type;
      end if;
      delete from public.appointment_type_providers x where x.appointment_type_id=v_id
        and x.provider_id<>all(v_ids);
      insert into public.appointment_type_providers(appointment_type_id,provider_id)
        select v_id,p from unnest(v_ids) p on conflict do nothing;

    elsif v_kind='reorder_appointment_types' then
      if p_command-array['kind','id','expectedVersion','position']<>'{}'::jsonb
        or jsonb_typeof(p_command->'position') is distinct from 'number' then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_position:=(p_command->>'position')::integer;
      -- The whole order is rewritten, so every live type is locked, in id order.
      perform 1 from public.appointment_types where archived_at is null order by id for update;
      select * into v_type from public.appointment_types where id=v_id and archived_at is null;
      if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
      if v_type.version<>v_version then
        return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_type.version);
      end if;
      select count(*) into v_count from public.appointment_types where archived_at is null;
      if v_position not between 1 and v_count then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_before:=public.portal_scheduling_settings_record('appointment_type',v_id)
        ||jsonb_build_object('order',(select jsonb_agg(id order by sort_order,lower(name),id)
          from public.appointment_types where archived_at is null));
      -- Position counts from 1 in booking order: the moved type takes it and the others close up.
      with others as (
        select id,row_number() over(order by sort_order,lower(name),id) as n
        from public.appointment_types where archived_at is null and id<>v_id
      ), placed as (
        select id,case when n<v_position then n else n+1 end as position from others
        union all select v_id,v_position
      )
      update public.appointment_types t set sort_order=placed.position
        from placed where placed.id=t.id and t.sort_order is distinct from placed.position;
      update public.appointment_types set version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_type;
      v_after:=public.portal_scheduling_settings_record('appointment_type',v_id)
        ||jsonb_build_object('order',(select jsonb_agg(id order by sort_order,lower(name),id)
          from public.appointment_types where archived_at is null));

    else -- set_appointment_type_active, delete_appointment_type
      if (v_kind='set_appointment_type_active' and (p_command-array['kind','id','expectedVersion','active']<>'{}'::jsonb
          or jsonb_typeof(p_command->'active') is distinct from 'boolean'))
        or (v_kind='delete_appointment_type' and p_command-array['kind','id','expectedVersion']<>'{}'::jsonb) then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      select * into v_type from public.appointment_types where id=v_id and archived_at is null for update;
      if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
      if v_type.version<>v_version then
        return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_type.version);
      end if;
      v_before:=public.portal_scheduling_settings_record('appointment_type',v_id);
      if v_kind='set_appointment_type_active' then
        -- Off hides the type from booking; appointments already booked keep it.
        update public.appointment_types set active=(p_command->>'active')::boolean,version=version+1,
          updated_by=p_actor_id,updated_at=v_now where id=v_id returning * into v_type;
      else
        -- Only a type no appointment has used can go; the row stays for its history.
        if exists(select 1 from public.appointments where appointment_type_id=v_id) then
          return jsonb_build_object('ok',false,'code','type_in_use');
        end if;
        update public.appointment_types set active=false,archived_at=v_now,version=version+1,
          updated_by=p_actor_id,updated_at=v_now where id=v_id returning * into v_type;
        delete from public.appointment_type_providers where appointment_type_id=v_id;
      end if;
    end if;
    v_version:=v_type.version;
    v_aspect:=v_type.version;

  ------------------------------------------------------------------ locations
  else
    -- Booking locks the provider before the office, so a change that moves providers' hours here
    -- locks them first too.
    if v_kind in ('save_location_details','retire_location') then
      perform 1 from public.scheduling_providers p where exists(select 1 from public.provider_hours h
        where h.provider_id=p.id and h.location_id=v_id and (h.valid_to is null or h.valid_to>=v_today))
        order by p.id for update;
    end if;
    select * into v_location from public.scheduling_locations where id=v_id for update;
    if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
    v_before:=public.portal_scheduling_settings_record('location',v_id);

    if v_kind='save_location_details' then
      if p_command-array['kind','id','expectedVersion','name','street','city','region','postal','mapsQuery',
          'hours','keepBooked','dryRun']<>'{}'::jsonb
        or not (p_command ?& array['name','street','city','region','postal','mapsQuery','hours','keepBooked','dryRun'])
        or jsonb_typeof(p_command->'name') is distinct from 'string'
        or jsonb_typeof(p_command->'street') is distinct from 'string'
        or jsonb_typeof(p_command->'city') is distinct from 'string'
        or jsonb_typeof(p_command->'region') is distinct from 'string'
        or jsonb_typeof(p_command->'postal') is distinct from 'string'
        or jsonb_typeof(p_command->'mapsQuery') is distinct from 'string'
        or jsonb_typeof(p_command->'keepBooked') is distinct from 'boolean'
        or jsonb_typeof(p_command->'dryRun') is distinct from 'boolean'
        or not public.portal_settings_hours_valid(p_command->'hours',array['weekday','openMinute','closeMinute'])
        or jsonb_array_length(p_command->'hours')=0
        or (select count(distinct value->>'weekday') from jsonb_array_elements(p_command->'hours'))
          <>jsonb_array_length(p_command->'hours') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_name:=p_command->>'name'; v_hours:=p_command->'hours';
      v_keep:=(p_command->>'keepBooked')::boolean;
      v_dry_run:=(p_command->>'dryRun')::boolean;
      if char_length(v_name) not between 1 and 120 or v_name<>btrim(v_name)
        or char_length(p_command->>'street') not between 1 and 200 or p_command->>'street'<>btrim(p_command->>'street')
        or char_length(p_command->>'city') not between 1 and 120 or p_command->>'city'<>btrim(p_command->>'city')
        or char_length(p_command->>'region') not between 1 and 60 or p_command->>'region'<>btrim(p_command->>'region')
        or p_command->>'postal' !~ '^[0-9]{5}(-[0-9]{4})?$'
        or char_length(p_command->>'mapsQuery') not between 1 and 300
        or p_command->>'mapsQuery'<>btrim(p_command->>'mapsQuery') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      if v_location.details_version<>v_version then
        return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_location.details_version);
      end if;
      -- Providers' hours here follow the office from today. A row on office hours takes the new
      -- day; a custom row keeps its times inside it; a weekday the office no longer opens drops
      -- the row. Only the rows that change are listed; newOpen is null for a row that goes.
      select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'providerId',c.provider_id,'weekday',c.weekday,
          'validFrom',c.valid_from,'validTo',c.valid_to,'followsOffice',c.follows_office,
          'newOpen',case when c.new_open is not null and c.new_close>c.new_open then c.new_open end,
          'newClose',case when c.new_open is not null and c.new_close>c.new_open then c.new_close end)),'[]'::jsonb)
        into v_cascade
        from (
          select h.id,h.provider_id,h.weekday,h.open_minute,h.close_minute,h.valid_from,h.valid_to,
            h.follows_office,
            case when n.open_minute is null then null
              when h.follows_office then n.open_minute
              else greatest(h.open_minute,n.open_minute) end as new_open,
            case when n.open_minute is null then null
              when h.follows_office then n.close_minute
              else least(h.close_minute,n.close_minute) end as new_close
          from public.provider_hours h
          join public.scheduling_providers p on p.id=h.provider_id and p.active
          left join lateral (select (x->>'openMinute')::integer as open_minute,(x->>'closeMinute')::integer as close_minute
            from jsonb_array_elements(v_hours) x where (x->>'weekday')::integer=h.weekday) n on true
          where h.location_id=v_id and (h.valid_to is null or h.valid_to>=v_today)
        ) c
        where c.new_open is null or c.new_close<=c.new_open
          or c.new_open<>c.open_minute or c.new_close<>c.close_minute;
      select coalesce(jsonb_agg(jsonb_build_object('providerId',p.id,'providerName',p.name,'weekdays',w.days)
          order by p.sort_order,lower(p.name),p.id),'[]'::jsonb)
        into v_adjusted
        from (select (c->>'providerId')::uuid as provider_id,jsonb_agg(distinct (c->>'weekday')::integer) as days
          from jsonb_array_elements(v_cascade) c group by 1) w
        join public.scheduling_providers p on p.id=w.provider_id;
      -- The appointments the providers' new hours would leave outside them.
      v_conflicts:='[]'::jsonb;
      v_provider_before:='{}'::jsonb;
      for v_peer in select distinct (c->>'providerId')::uuid as id from jsonb_array_elements(v_cascade) c loop
        v_schedule:=public.portal_provider_schedule(v_peer.id);
        v_provider_before:=v_provider_before||jsonb_build_object(v_peer.id::text,
          public.portal_scheduling_settings_record('provider',v_peer.id));
        select coalesce(jsonb_agg(r),'[]'::jsonb) into v_new_hours from (
          select jsonb_build_object('locationId',h.location_id,'weekday',h.weekday,'openMinute',h.open_minute,
              'closeMinute',h.close_minute,'validFrom',h.valid_from,'validTo',h.valid_to) as r
            from public.provider_hours h where h.provider_id=v_peer.id
            and not exists(select 1 from jsonb_array_elements(v_cascade) c where (c->>'id')::uuid=h.id)
          union all
          select jsonb_build_object('locationId',v_id,'weekday',h.weekday,'openMinute',h.open_minute,
              'closeMinute',h.close_minute,'validFrom',h.valid_from,'validTo',v_today-1)
            from jsonb_array_elements(v_cascade) c join public.provider_hours h on h.id=(c->>'id')::uuid
            where h.provider_id=v_peer.id and h.valid_from<v_today
          union all
          select jsonb_build_object('locationId',v_id,'weekday',h.weekday,'openMinute',(c->>'newOpen')::integer,
              'closeMinute',(c->>'newClose')::integer,'validFrom',greatest(h.valid_from,v_today),'validTo',h.valid_to)
            from jsonb_array_elements(v_cascade) c join public.provider_hours h on h.id=(c->>'id')::uuid
            where h.provider_id=v_peer.id and c->>'newOpen' is not null
        ) moved;
        v_conflicts:=v_conflicts||public.portal_provider_hours_conflicts(v_peer.id,v_schedule,
          jsonb_build_object('hours',v_new_hours,'exceptions',v_schedule->'exceptions'),v_now);
      end loop;
      if v_dry_run then
        return jsonb_build_object('ok',true,'dryRun',true,'entity','location','id',v_id,
          'version',v_location.details_version,'conflicts',v_conflicts,'adjusted',v_adjusted);
      end if;
      if jsonb_array_length(v_conflicts)>0 and not v_keep then
        return jsonb_build_object('ok',false,'code','schedule_in_use','conflicts',v_conflicts,
          'adjusted',v_adjusted);
      end if;
      update public.scheduling_locations set name=v_name,street=p_command->>'street',city=p_command->>'city',
        region=p_command->>'region',postal=p_command->>'postal',maps_query=p_command->>'mapsQuery',
        details_version=details_version+1,version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_location;
      delete from public.location_hours where location_id=v_id;
      insert into public.location_hours(location_id,weekday,open_minute,close_minute)
        select v_id,(o->>'weekday')::integer,(o->>'openMinute')::integer,(o->>'closeMinute')::integer
        from jsonb_array_elements(v_hours) o;
      -- A row that began before today keeps its past and continues from today with the new edges.
      insert into public.provider_hours(provider_id,location_id,weekday,open_minute,close_minute,valid_from,valid_to,
          follows_office)
        select (c->>'providerId')::uuid,v_id,(c->>'weekday')::integer,(c->>'newOpen')::integer,
          (c->>'newClose')::integer,v_today,(c->>'validTo')::date,(c->>'followsOffice')::boolean
        from jsonb_array_elements(v_cascade) c
        where (c->>'validFrom')::date<v_today and c->>'newOpen' is not null;
      update public.provider_hours h set valid_to=v_today-1
        from jsonb_array_elements(v_cascade) c
        where h.id=(c->>'id')::uuid and h.valid_from<v_today;
      update public.provider_hours h set open_minute=(c->>'newOpen')::integer,close_minute=(c->>'newClose')::integer
        from jsonb_array_elements(v_cascade) c
        where h.id=(c->>'id')::uuid and h.valid_from>=v_today and c->>'newOpen' is not null;
      delete from public.provider_hours h using jsonb_array_elements(v_cascade) c
        where h.id=(c->>'id')::uuid and h.valid_from>=v_today and c->>'newOpen' is null;
      if jsonb_array_length(v_adjusted)=0 then v_adjusted:=null; end if;
      if jsonb_array_length(v_conflicts)=0 then v_conflicts:=null; end if;

    elsif v_kind in ('retire_location','restore_location') then
      if p_command-array['kind','id','expectedVersion']<>'{}'::jsonb then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      if v_location.details_version<>v_version then
        return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_location.details_version);
      end if;
      if v_kind='retire_location' then
        if v_location.active and (select count(*) from public.scheduling_locations where active)<=1 then
          return jsonb_build_object('ok',false,'code','last_location');
        end if;
        select array_agg(a.id) into v_ids from public.appointments a
          where a.location_id=v_id and a.status in ('scheduled','checked_in') and a.ends_at>v_now;
        if v_ids is not null then
          return jsonb_build_object('ok',false,'code','schedule_in_use',
            'conflicts',public.portal_settings_conflicts(v_ids));
        end if;
        -- Every provider's weekly hours here end yesterday; their other offices keep theirs.
        select coalesce(jsonb_object_agg(p.id::text,public.portal_scheduling_settings_record('provider',p.id)),'{}'::jsonb),
            coalesce(jsonb_agg(jsonb_build_object('providerId',p.id,'providerName',p.name,'weekdays',
              (select jsonb_agg(distinct h.weekday) from public.provider_hours h where h.provider_id=p.id
                and h.location_id=v_id and (h.valid_to is null or h.valid_to>=v_today)))
              order by p.sort_order,lower(p.name),p.id),'[]'::jsonb)
          into v_provider_before,v_adjusted
          from public.scheduling_providers p where exists(select 1 from public.provider_hours h
            where h.provider_id=p.id and h.location_id=v_id and (h.valid_to is null or h.valid_to>=v_today));
        update public.provider_hours set valid_to=v_today-1
          where location_id=v_id and valid_from<v_today and (valid_to is null or valid_to>=v_today);
        delete from public.provider_hours where location_id=v_id and valid_from>=v_today;
        if jsonb_array_length(v_adjusted)=0 then v_adjusted:=null; end if;
      end if;
      update public.scheduling_locations set active=(v_kind='restore_location'),
        details_version=details_version+1,version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_location;

    elsif v_kind='add_location_closure' then
      if p_command-array['kind','id','closedOn','closedThrough','note','dryRun']<>'{}'::jsonb
        or not (p_command ?& array['closedOn','closedThrough','note','dryRun'])
        or jsonb_typeof(p_command->'closedOn') is distinct from 'string'
        or (p_command->>'closedOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or jsonb_typeof(p_command->'closedThrough') is distinct from 'string'
        or (p_command->>'closedThrough') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or jsonb_typeof(p_command->'note') not in ('string','null')
        or jsonb_typeof(p_command->'dryRun') is distinct from 'boolean' then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_first:=(p_command->>'closedOn')::date; v_last:=(p_command->>'closedThrough')::date;
      v_text:=p_command->>'note';
      v_dry_run:=(p_command->>'dryRun')::boolean;
      if v_first<v_today or v_last<v_first or v_last-v_first>60 or v_last>v_today+1100
        or (v_text is not null and (char_length(v_text) not between 1 and 120 or v_text<>btrim(v_text))) then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      if not exists(select 1 from generate_series(v_first::timestamp,v_last::timestamp,interval '1 day') d
        where not exists(select 1 from public.location_closures c where c.location_id=v_id and c.closed_on=d::date)) then
        return jsonb_build_object('ok',false,'code','already_closed');
      end if;
      v_from:=v_first::timestamp at time zone 'America/New_York';
      v_until:=(v_last+1)::timestamp at time zone 'America/New_York';
      -- A closed day never cancels an appointment: the ones those days are returned to be rebooked.
      select array_agg(a.id) into v_ids from public.appointments a
        where a.location_id=v_id and a.status in ('scheduled','checked_in')
        and a.starts_at>=v_from and a.starts_at<v_until;
      v_conflicts:=public.portal_settings_conflicts(coalesce(v_ids,'{}'));
      if v_dry_run then
        return jsonb_build_object('ok',true,'dryRun',true,'entity','location','id',v_id,
          'version',v_location.version,'conflicts',v_conflicts);
      end if;
      insert into public.location_closures(location_id,closed_on,note,created_by,created_at)
        select v_id,d::date,v_text,p_actor_id,v_now
        from generate_series(v_first::timestamp,v_last::timestamp,interval '1 day') d
        where not exists(select 1 from public.location_closures c where c.location_id=v_id and c.closed_on=d::date);
      update public.scheduling_locations set version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_location;

    else -- remove_location_closure
      if p_command-array['kind','id','closureIds']<>'{}'::jsonb
        or jsonb_typeof(p_command->'closureIds') is distinct from 'array'
        or jsonb_array_length(p_command->'closureIds') not between 1 and 61
        or exists(select 1 from jsonb_array_elements(p_command->'closureIds') x where jsonb_typeof(x) is distinct from 'string') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      select array_agg(distinct x::uuid) into v_ids from jsonb_array_elements_text(p_command->'closureIds') x;
      delete from public.location_closures where id=any(v_ids) and location_id=v_id;
      if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
      update public.scheduling_locations set version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_id returning * into v_location;
    end if;
    v_version:=v_location.version;
    v_aspect:=case when v_kind in ('add_location_closure','remove_location_closure') then v_location.version
      else v_location.details_version end;
  end if;

  -- An office change that moved providers' hours records each provider's change as well.
  if v_provider_before is not null and v_provider_before<>'{}'::jsonb then
    for v_peer in select key::uuid as id,value as record_before from jsonb_each(v_provider_before) loop
      update public.scheduling_providers set version=version+1,updated_by=p_actor_id,updated_at=v_now
        where id=v_peer.id returning * into v_provider;
      insert into public.scheduling_changes(entity,entity_id,provider_id,version,command,before_record,
        after_record,actor_id,actor_email,occurred_at)
        values('provider',v_peer.id,v_peer.id,v_provider.version,v_kind,v_peer.record_before,
          public.portal_scheduling_settings_record('provider',v_peer.id),p_actor_id,v_staff.email,v_now);
    end loop;
  end if;

  v_after:=coalesce(v_after,public.portal_scheduling_settings_record(v_entity,v_id));
  insert into public.scheduling_changes(entity,entity_id,provider_id,location_id,appointment_type_id,
    version,command,before_record,after_record,actor_id,actor_email,occurred_at)
    values(v_entity,v_id,case when v_entity='provider' then v_id end,case when v_entity='location' then v_id end,
      case when v_entity='appointment_type' then v_id end,v_version,v_kind,v_before,v_after,p_actor_id,v_staff.email,v_now)
    returning id into v_change_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
    values(v_staff.email,'scheduling.'||v_kind,'scheduling',v_id,'staff',p_idempotency_key,
      jsonb_build_object('entity',v_entity,'version',v_version),v_now);
  v_result:=jsonb_build_object('ok',true,'entity',v_entity,'id',v_id,'version',v_aspect);
  if v_conflicts is not null then v_result:=v_result||jsonb_build_object('conflicts',v_conflicts); end if;
  if v_adjusted is not null then v_result:=v_result||jsonb_build_object('adjusted',v_adjusted); end if;
  insert into public.scheduling_command_receipts(idempotency_key,change_id,actor_id,fingerprint,result,created_at)
    values(p_idempotency_key,v_change_id,p_actor_id,p_fingerprint,v_result,v_now);
  return v_result;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format
  or numeric_value_out_of_range then
  return jsonb_build_object('ok',false,'code','invalid_command');
end;
$$;
revoke execute on function public.portal_save_scheduling_settings(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) from public, anon, authenticated;
grant execute on function public.portal_save_scheduling_settings(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) to service_role;

-- Settings: set the booking interval. Admin-only, idempotent by key, checked against the
-- version the window last read.
create function public.portal_set_booking_interval(
  p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_staff public.staff_profiles%rowtype;
  v_receipt public.scheduling_command_receipts%rowtype;
  v_practice public.scheduling_practice%rowtype;
  v_id uuid;
  v_version bigint;
  v_minutes integer;
  v_before jsonb;
  v_after jsonb;
  v_now timestamptz;
  v_change_id uuid;
  v_result jsonb;
begin
  select * into v_staff from public.staff_profiles
    where user_id=p_actor_id and active and onboarded_at is not null for share;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if v_staff.role<>'admin' then return jsonb_build_object('ok',false,'code','forbidden'); end if;
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_command) is distinct from 'object'
    or p_command->>'kind' is distinct from 'set_booking_interval'
    or p_command-array['kind','id','expectedVersion','minutes']<>'{}'::jsonb
    or jsonb_typeof(p_command->'id') is distinct from 'string'
    or jsonb_typeof(p_command->'expectedVersion') is distinct from 'number'
    or jsonb_typeof(p_command->'minutes') is distinct from 'number' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  v_id:=(p_command->>'id')::uuid;
  v_version:=(p_command->>'expectedVersion')::bigint;
  v_minutes:=(p_command->>'minutes')::integer;
  if v_version not between 1 and 9007199254740991 or v_minutes not between 15 and 480 or v_minutes%15<>0 then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wgi:scheduling:'||p_idempotency_key::text,0));
  select * into v_receipt from public.scheduling_command_receipts where idempotency_key=p_idempotency_key;
  if found then
    if v_receipt.actor_id<>p_actor_id or v_receipt.fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','idempotency_conflict');
    end if;
    return v_receipt.result;
  end if;

  select * into v_practice from public.scheduling_practice where id=v_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  if v_practice.version<>v_version then
    return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_practice.version);
  end if;
  v_now:=clock_timestamp();
  v_before:=jsonb_build_object('id',v_practice.id,'bookingIntervalMinutes',v_practice.booking_interval_minutes,
    'version',v_practice.version);
  update public.scheduling_practice set booking_interval_minutes=v_minutes,version=version+1,
    updated_by=p_actor_id,updated_at=v_now
    where id=v_id returning * into v_practice;
  v_after:=jsonb_build_object('id',v_practice.id,'bookingIntervalMinutes',v_practice.booking_interval_minutes,
    'version',v_practice.version);
  insert into public.scheduling_changes(entity,entity_id,version,command,before_record,after_record,
    actor_id,actor_email,occurred_at)
    values('practice',v_id,v_practice.version,'set_booking_interval',v_before,v_after,p_actor_id,
      v_staff.email,v_now)
    returning id into v_change_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
    values(v_staff.email,'scheduling.set_booking_interval','scheduling',v_id,'staff',p_idempotency_key,
      jsonb_build_object('entity','practice','version',v_practice.version),v_now);
  v_result:=jsonb_build_object('ok',true,'entity','practice','id',v_id,'version',v_practice.version);
  insert into public.scheduling_command_receipts(idempotency_key,change_id,actor_id,fingerprint,result,created_at)
    values(p_idempotency_key,v_change_id,p_actor_id,p_fingerprint,v_result,v_now);
  return v_result;
exception when invalid_text_representation or numeric_value_out_of_range then
  return jsonb_build_object('ok',false,'code','invalid_command');
end;
$$;
revoke execute on function public.portal_set_booking_interval(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) from public, anon, authenticated;
grant execute on function public.portal_set_booking_interval(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) to service_role;

-- Sets a provider's hours for one day (scope 'date') or for that weekday from the day on (scope
-- 'weekday_from'). windows is the whole day: every window the provider works, at any office. A
-- dry run, and a change that would strand appointments, write nothing; both answer with what the
-- change would do.
create function public.portal_set_provider_day_hours(
  p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_staff public.staff_profiles%rowtype;
  v_receipt public.scheduling_command_receipts%rowtype;
  v_provider public.scheduling_providers%rowtype;
  v_item jsonb;
  v_id uuid;
  v_version bigint;
  v_day date;
  v_scope text;
  v_windows jsonb;
  v_dry_run boolean;
  v_weekday integer;
  v_today date:=(statement_timestamp() at time zone 'America/New_York')::date;
  v_now timestamptz:=clock_timestamp();
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_lock timestamptz;
  v_past text;
  v_before jsonb;
  v_after jsonb;
  v_conflicts jsonb;
  v_open integer;
  v_code text;
  v_change_id uuid;
  v_result jsonb;
begin
  select * into v_staff from public.staff_profiles
    where user_id=p_actor_id and active and onboarded_at is not null for share;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if v_staff.role<>'admin' then return jsonb_build_object('ok',false,'code','forbidden'); end if;
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_command) is distinct from 'object' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wgi:scheduling:'||p_idempotency_key::text,0));
  select * into v_receipt from public.scheduling_command_receipts where idempotency_key=p_idempotency_key;
  if found then
    if v_receipt.actor_id<>p_actor_id or v_receipt.fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','idempotency_conflict');
    end if;
    return v_receipt.result;
  end if;

  if p_command-array['providerId','date','scope','windows','expectedVersion','dryRun']<>'{}'::jsonb
    or not (p_command ?& array['providerId','date','scope','windows','expectedVersion','dryRun'])
    or jsonb_typeof(p_command->'providerId') is distinct from 'string'
    or jsonb_typeof(p_command->'date') is distinct from 'string'
    or (p_command->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(p_command->>'scope','') not in ('date','weekday_from')
    or jsonb_typeof(p_command->'windows') is distinct from 'array'
    or jsonb_array_length(p_command->'windows')>24
    or jsonb_typeof(p_command->'expectedVersion') is distinct from 'number'
    or jsonb_typeof(p_command->'dryRun') is distinct from 'boolean' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  v_windows:=p_command->'windows';
  for v_item in select value from jsonb_array_elements(v_windows) loop
    if jsonb_typeof(v_item) is distinct from 'object'
      or v_item-array['locationId','openMinute','closeMinute']<>'{}'::jsonb
      or jsonb_typeof(v_item->'locationId') is distinct from 'string'
      or jsonb_typeof(v_item->'openMinute') is distinct from 'number'
      or jsonb_typeof(v_item->'closeMinute') is distinct from 'number' then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    if (v_item->>'openMinute')::integer not between 0 and 1425
      or (v_item->>'closeMinute')::integer not between 15 and 1440
      or (v_item->>'closeMinute')::integer<=(v_item->>'openMinute')::integer
      or (v_item->>'openMinute')::integer%15<>0 or (v_item->>'closeMinute')::integer%15<>0 then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
  end loop;
  -- A provider is in one place at a time, and two windows that touch at one office are one
  -- window: a visit across the seam must fit a single window to be booked.
  if exists(select 1 from jsonb_array_elements(v_windows) with ordinality a(v,i)
    join jsonb_array_elements(v_windows) with ordinality b(v,j) on a.i<b.j
    where (a.v->>'openMinute')::integer<(b.v->>'closeMinute')::integer
      and (b.v->>'openMinute')::integer<(a.v->>'closeMinute')::integer
      or (a.v->>'locationId'=b.v->>'locationId'
        and ((a.v->>'closeMinute')::integer=(b.v->>'openMinute')::integer
          or (b.v->>'closeMinute')::integer=(a.v->>'openMinute')::integer))) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  v_id:=(p_command->>'providerId')::uuid;
  v_version:=(p_command->>'expectedVersion')::bigint;
  v_day:=(p_command->>'date')::date;
  v_scope:=p_command->>'scope';
  v_dry_run:=(p_command->>'dryRun')::boolean;
  if v_version not between 1 and 9007199254740991 or v_day<v_today or v_day>v_today+730 then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  v_weekday:=extract(dow from v_day)::integer;
  v_day_start:=v_day::timestamp at time zone 'America/New_York';
  v_day_end:=(v_day+1)::timestamp at time zone 'America/New_York';

  select * into v_provider from public.scheduling_providers where id=v_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  if not v_provider.active or not v_provider.bookable then
    return jsonb_build_object('ok',false,'code','provider_not_bookable');
  end if;
  if v_provider.version<>v_version then
    return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_provider.version);
  end if;
  perform 1 from public.scheduling_locations l where l.id in (
    select (value->>'locationId')::uuid from jsonb_array_elements(v_windows)) order by l.id for share;
  if exists(select 1 from jsonb_array_elements(v_windows) w where not exists(
    select 1 from public.scheduling_locations where id=(w->>'locationId')::uuid and active)) then
    return jsonb_build_object('ok',false,'code','location_unavailable');
  end if;
  if v_scope='date' and exists(select 1 from jsonb_array_elements(v_windows) w
    join public.location_closures c on c.location_id=(w->>'locationId')::uuid and c.closed_on=v_day) then
    return jsonb_build_object('ok',false,'code','location_closed');
  end if;
  if exists(select 1 from jsonb_array_elements(v_windows) w where not public.portal_office_hours_allow(
    (w->>'locationId')::uuid,v_weekday,(w->>'openMinute')::integer,(w->>'closeMinute')::integer)) then
    return jsonb_build_object('ok',false,'code','outside_office_hours');
  end if;

  v_before:=public.portal_scheduling_settings_record('provider',v_id);
  -- The quarter hour now falls in is the earliest a change today can reach.
  if v_day=v_today then
    v_lock:=date_trunc('hour',v_now)+make_interval(mins=>(extract(minute from v_now)::integer/15)*15);
    v_past:=public.portal_provider_day_past(v_id,v_day,v_lock);
  end if;

  -- The change is written, then read back: what it strands and how much open time it leaves are
  -- answered by the schedule itself. A dry run or a refusal rolls the writes back.
  begin
    if v_scope='weekday_from' then
      delete from public.provider_hours where provider_id=v_id and weekday=v_weekday and valid_from>=v_day;
      update public.provider_hours set valid_to=v_day-1
        where provider_id=v_id and weekday=v_weekday and valid_from<v_day
        and (valid_to is null or valid_to>=v_day);
      insert into public.provider_hours(provider_id,location_id,weekday,open_minute,close_minute,valid_from,valid_to)
        select v_id,(w->>'locationId')::uuid,v_weekday,(w->>'openMinute')::integer,
          (w->>'closeMinute')::integer,v_day,null from jsonb_array_elements(v_windows) w;
    end if;
    -- The day's one-off hours go; any part of them outside the day stays.
    with gone as (
      delete from public.provider_time_exceptions
        where provider_id=v_id and reason is null and starts_at<v_day_end and ends_at>v_day_start
        returning location_id,kind,starts_at,ends_at
    )
    insert into public.provider_time_exceptions(provider_id,location_id,kind,starts_at,ends_at,reason)
      select v_id,location_id,kind,starts_at,v_day_start,null from gone where starts_at<v_day_start
      union all
      select v_id,location_id,kind,v_day_end,ends_at,null from gone where ends_at>v_day_end;
    if v_scope='date' then
      -- A window no single weekly window holds is added whole, so a visit inside it can be booked.
      insert into public.provider_time_exceptions(provider_id,location_id,kind,starts_at,ends_at,reason)
        select v_id,(w->>'locationId')::uuid,'available',
          (v_day::timestamp+make_interval(mins=>(w->>'openMinute')::integer)) at time zone 'America/New_York',
          (v_day::timestamp+make_interval(mins=>(w->>'closeMinute')::integer)) at time zone 'America/New_York',null
        from jsonb_array_elements(v_windows) w
        where not exists(select 1 from public.provider_hours h
          where h.provider_id=v_id and h.location_id=(w->>'locationId')::uuid and h.weekday=v_weekday
          and v_day>=h.valid_from and (h.valid_to is null or v_day<=h.valid_to)
          and h.open_minute<=(w->>'openMinute')::integer and h.close_minute>=(w->>'closeMinute')::integer);
      -- Weekly time the windows leave out is taken away, office by office.
      insert into public.provider_time_exceptions(provider_id,location_id,kind,starts_at,ends_at,reason)
        select v_id,x.location_id,'unavailable',lower(r),upper(r),null
        from (
          select g.location_id,
            coalesce((select range_agg(tstzrange(
                (v_day::timestamp+make_interval(mins=>h.open_minute)) at time zone 'America/New_York',
                (v_day::timestamp+make_interval(mins=>h.close_minute)) at time zone 'America/New_York','[)'))
              from public.provider_hours h
              where h.provider_id=v_id and h.location_id=g.location_id and h.weekday=v_weekday
              and v_day>=h.valid_from and (h.valid_to is null or v_day<=h.valid_to)),'{}'::tstzmultirange)
            - coalesce((select range_agg(tstzrange(
                (v_day::timestamp+make_interval(mins=>(w->>'openMinute')::integer)) at time zone 'America/New_York',
                (v_day::timestamp+make_interval(mins=>(w->>'closeMinute')::integer)) at time zone 'America/New_York','[)'))
              from jsonb_array_elements(v_windows) w
              where (w->>'locationId')::uuid=g.location_id),'{}'::tstzmultirange) as gap
          from (select distinct h.location_id from public.provider_hours h
            where h.provider_id=v_id and h.weekday=v_weekday
            and v_day>=h.valid_from and (h.valid_to is null or v_day<=h.valid_to)) g
        ) x cross join lateral unnest(x.gap) r;
    end if;

    v_after:=public.portal_scheduling_settings_record('provider',v_id);
    if v_lock is not null and public.portal_provider_day_past(v_id,v_day,v_lock)<>v_past then
      v_code:='hours_in_past';
    end if;
    v_conflicts:=public.portal_provider_hours_conflicts(v_id,v_before,v_after,v_day_start);
    if v_code is null and jsonb_array_length(v_conflicts)>0 then v_code:='schedule_in_use'; end if;
    select count(*)::integer into v_open
      from public.portal_schedule_greedy_opens(v_day,v_day,array[v_id],null,null);
    if v_code is not null or v_dry_run then
      raise exception using errcode='WGI01';
    end if;
  exception when sqlstate 'WGI01' then
    if v_code='schedule_in_use' then
      return jsonb_build_object('ok',false,'code',v_code,'conflicts',v_conflicts);
    elsif v_code is not null then
      return jsonb_build_object('ok',false,'code',v_code);
    end if;
    return jsonb_build_object('ok',true,'dryRun',true,'entity','provider','id',v_id,
      'version',v_provider.version,'openCount',v_open,'conflicts','[]'::jsonb);
  end;

  update public.scheduling_providers set version=version+1,updated_by=p_actor_id,updated_at=v_now
    where id=v_id returning * into v_provider;
  v_after:=v_after||jsonb_build_object('dayHours',jsonb_build_object('scope',v_scope,'date',v_day,
    'windows',v_windows));
  insert into public.scheduling_changes(entity,entity_id,provider_id,version,command,before_record,
    after_record,actor_id,actor_email,occurred_at)
    values('provider',v_id,v_id,v_provider.version,'set_provider_day_hours',v_before,v_after,
      p_actor_id,v_staff.email,v_now)
    returning id into v_change_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
    values(v_staff.email,'scheduling.set_provider_day_hours','scheduling',v_id,'staff',p_idempotency_key,
      jsonb_build_object('entity','provider','version',v_provider.version,'scope',v_scope,'date',v_day),v_now);
  v_result:=jsonb_build_object('ok',true,'dryRun',false,'entity','provider','id',v_id,
    'version',v_provider.version,'changeId',v_change_id,'openCount',v_open,'conflicts','[]'::jsonb);
  insert into public.scheduling_command_receipts(idempotency_key,change_id,actor_id,fingerprint,result,created_at)
    values(p_idempotency_key,v_change_id,p_actor_id,p_fingerprint,v_result,v_now);
  return v_result;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format
  or numeric_value_out_of_range then
  return jsonb_build_object('ok',false,'code','invalid_command');
end;
$$;
revoke execute on function public.portal_set_provider_day_hours(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) from public, anon, authenticated;
grant execute on function public.portal_set_provider_day_hours(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) to service_role;

-- Undoes one day-hours change: the provider's hours and exceptions return to what they were,
-- when the provider has not changed since. Bookings do not change the provider, so a visit
-- booked into the added time meanwhile refuses the undo with the list.
create function public.portal_undo_provider_day_hours(
  p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_staff public.staff_profiles%rowtype;
  v_receipt public.scheduling_command_receipts%rowtype;
  v_change public.scheduling_changes%rowtype;
  v_provider public.scheduling_providers%rowtype;
  v_version bigint;
  v_day date;
  v_today date:=(statement_timestamp() at time zone 'America/New_York')::date;
  v_now timestamptz:=clock_timestamp();
  v_lock timestamptz;
  v_past text;
  v_before jsonb;
  v_after jsonb;
  v_conflicts jsonb;
  v_code text;
  v_change_id uuid;
  v_result jsonb;
begin
  select * into v_staff from public.staff_profiles
    where user_id=p_actor_id and active and onboarded_at is not null for share;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if v_staff.role<>'admin' then return jsonb_build_object('ok',false,'code','forbidden'); end if;
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_command) is distinct from 'object'
    or p_command-array['changeId','expectedVersion']<>'{}'::jsonb
    or jsonb_typeof(p_command->'changeId') is distinct from 'string'
    or jsonb_typeof(p_command->'expectedVersion') is distinct from 'number' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wgi:scheduling:'||p_idempotency_key::text,0));
  select * into v_receipt from public.scheduling_command_receipts where idempotency_key=p_idempotency_key;
  if found then
    if v_receipt.actor_id<>p_actor_id or v_receipt.fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','idempotency_conflict');
    end if;
    return v_receipt.result;
  end if;
  v_version:=(p_command->>'expectedVersion')::bigint;
  select * into v_change from public.scheduling_changes
    where id=(p_command->>'changeId')::uuid and command='set_provider_day_hours';
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  select * into v_provider from public.scheduling_providers where id=v_change.provider_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  if v_provider.version<>v_version or v_change.version<>v_version then
    return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_provider.version);
  end if;
  v_day:=(v_change.after_record->'dayHours'->>'date')::date;
  v_before:=public.portal_scheduling_settings_record('provider',v_provider.id);
  if v_day=v_today then
    v_lock:=date_trunc('hour',v_now)+make_interval(mins=>(extract(minute from v_now)::integer/15)*15);
    v_past:=public.portal_provider_day_past(v_provider.id,v_day,v_lock);
  end if;

  begin
    delete from public.provider_hours where provider_id=v_provider.id;
    delete from public.provider_time_exceptions where provider_id=v_provider.id;
    insert into public.provider_hours(provider_id,location_id,weekday,open_minute,close_minute,valid_from,valid_to)
      select v_provider.id,(h->>'locationId')::uuid,(h->>'weekday')::integer,(h->>'openMinute')::integer,
        (h->>'closeMinute')::integer,(h->>'validFrom')::date,(h->>'validTo')::date
      from jsonb_array_elements(v_change.before_record->'hours') h;
    insert into public.provider_time_exceptions(provider_id,location_id,kind,starts_at,ends_at,reason)
      select v_provider.id,(e->>'locationId')::uuid,e->>'kind',(e->>'startsAt')::timestamptz,
        (e->>'endsAt')::timestamptz,e->>'reason'
      from jsonb_array_elements(v_change.before_record->'exceptions') e;
    v_after:=public.portal_scheduling_settings_record('provider',v_provider.id);
    if v_lock is not null and public.portal_provider_day_past(v_provider.id,v_day,v_lock)<>v_past then
      v_code:='hours_in_past';
    end if;
    v_conflicts:=public.portal_provider_hours_conflicts(v_provider.id,v_before,v_after,
      v_day::timestamp at time zone 'America/New_York');
    if v_code is null and jsonb_array_length(v_conflicts)>0 then v_code:='schedule_in_use'; end if;
    if v_code is not null then raise exception using errcode='WGI01'; end if;
  exception when sqlstate 'WGI01' then
    if v_code='schedule_in_use' then
      return jsonb_build_object('ok',false,'code',v_code,'conflicts',v_conflicts);
    end if;
    return jsonb_build_object('ok',false,'code',v_code);
  end;

  update public.scheduling_providers set version=version+1,updated_by=p_actor_id,updated_at=v_now
    where id=v_provider.id returning * into v_provider;
  insert into public.scheduling_changes(entity,entity_id,provider_id,version,command,before_record,
    after_record,compensates_change_id,actor_id,actor_email,occurred_at)
    values('provider',v_provider.id,v_provider.id,v_provider.version,'undo',v_before,v_after,v_change.id,
      p_actor_id,v_staff.email,v_now)
    returning id into v_change_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
    values(v_staff.email,'scheduling.undo','scheduling',v_provider.id,'staff',p_idempotency_key,
      jsonb_build_object('entity','provider','version',v_provider.version,
        'compensates_change_id',v_change.id),v_now);
  v_result:=jsonb_build_object('ok',true,'entity','provider','id',v_provider.id,'version',v_provider.version);
  insert into public.scheduling_command_receipts(idempotency_key,change_id,actor_id,fingerprint,result,created_at)
    values(p_idempotency_key,v_change_id,p_actor_id,p_fingerprint,v_result,v_now);
  return v_result;
exception when invalid_text_representation or numeric_value_out_of_range then
  return jsonb_build_object('ok',false,'code','invalid_command');
when unique_violation then
  return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_provider.version);
end;
$$;
revoke execute on function public.portal_undo_provider_day_hours(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) from public, anon, authenticated;
grant execute on function public.portal_undo_provider_day_hours(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) to service_role;

-- What the Hours sheet shows for one practice day: each office's hours that weekday, and each
-- bookable provider's hours that day, their weekly hours for the weekday, the office they usually
-- work at, the weekdays they usually work, their time off, and the visits they have that day. Admins only, like the commands.
create function public.portal_day_hours(p_actor_id uuid, p_date date)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_role text;
  v_now timestamptz:=statement_timestamp();
  v_today date:=(statement_timestamp() at time zone 'America/New_York')::date;
  v_weekday integer:=extract(dow from p_date)::integer;
  v_start timestamptz:=p_date::timestamp at time zone 'America/New_York';
  v_end timestamptz:=(p_date+1)::timestamp at time zone 'America/New_York';
begin
  select role into v_role from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if v_role<>'admin' then return jsonb_build_object('ok',false,'code','forbidden'); end if;
  if p_date is null then return jsonb_build_object('ok',false,'code','invalid_command'); end if;
  return jsonb_build_object('ok',true,'observedAt',v_now,'today',v_today,'date',p_date,'weekday',v_weekday,
    'locations',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,
        'openMinute',h.open_minute,'closeMinute',h.close_minute,
        'closed',exists(select 1 from public.location_closures c where c.location_id=l.id and c.closed_on=p_date)
          or (h.location_id is null and exists(select 1 from public.location_hours x where x.location_id=l.id)))
        order by l.name,l.id)
      from public.scheduling_locations l
      left join public.location_hours h on h.location_id=l.id and h.weekday=v_weekday
      where l.active),'[]'::jsonb),
    'providers',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'version',p.version,
        'windows',public.portal_provider_day_windows(p.id,p_date),
        'weekly',coalesce((select jsonb_agg(jsonb_build_object('locationId',h.location_id,
            'openMinute',h.open_minute,'closeMinute',h.close_minute) order by h.open_minute,h.id)
          from public.provider_hours h where h.provider_id=p.id and h.weekday=v_weekday
          and p_date>=h.valid_from and (h.valid_to is null or p_date<=h.valid_to)),'[]'::jsonb),
        -- The office their current weekly hours use most, so a provider who is off that day still
        -- groups under an office.
        'homeLocationId',(select h.location_id from public.provider_hours h where h.provider_id=p.id
          and p_date>=h.valid_from and (h.valid_to is null or p_date<=h.valid_to)
          group by h.location_id order by count(*) desc,h.location_id limit 1),
        'usualWeekdays',coalesce((select jsonb_agg(distinct h.weekday)
          from public.provider_hours h where h.provider_id=p.id
          and p_date>=h.valid_from and (h.valid_to is null or p_date<=h.valid_to)),'[]'::jsonb),
        'timeOff',coalesce((select jsonb_agg(jsonb_build_object('reason',e.reason,
            'startMinute',(extract(epoch from (greatest(e.starts_at,v_start) at time zone 'America/New_York')-p_date::timestamp)/60)::integer,
            'endMinute',(extract(epoch from (least(e.ends_at,v_end) at time zone 'America/New_York')-p_date::timestamp)/60)::integer)
            order by e.starts_at,e.id)
          from public.provider_time_exceptions e where e.provider_id=p.id and e.kind='unavailable'
          and e.reason is not null and e.starts_at<v_end and e.ends_at>v_start),'[]'::jsonb),
        'bookings',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'locationId',a.location_id,
            'startsAt',a.starts_at,'endsAt',a.ends_at,'status',a.status,
            'patientName',pt.name,'patientListName',(regexp_match(pt.name,'(\S+)$'))[1])
            order by a.starts_at,a.id)
          from public.appointments a join public.patients pt on pt.id=a.patient_id
          where a.provider_id=p.id and a.status in ('scheduled','checked_in','completed')
          and a.starts_at>=v_start and a.starts_at<v_end),'[]'::jsonb))
      order by p.sort_order,lower(p.name),p.id)
      from public.scheduling_providers p where p.active and p.bookable),'[]'::jsonb));
end;
$$;
revoke execute on function public.portal_day_hours(p_actor_id uuid, p_date date) from public, anon, authenticated;
grant execute on function public.portal_day_hours(p_actor_id uuid, p_date date) to service_role;

-- Everything the Settings window shows. Each provider and office carries the versions of the
-- parts Settings edits, retired ones are listed apart so they can be restored, and needsNewTime
-- lists the upcoming appointments that the current hours, time off or closed days no longer
-- cover, with why.
create or replace function public.portal_scheduling_settings(p_actor_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_role text;
  v_now timestamptz:=statement_timestamp();
  v_today date:=(statement_timestamp() at time zone 'America/New_York')::date;
  v_result jsonb;
begin
  select role into v_role from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  select jsonb_build_object('ok',true,'observedAt',v_now,'today',v_today,'timeZone','America/New_York',
    'canEdit',v_role='admin',
    'practice',(select jsonb_build_object('id',s.id,'bookingIntervalMinutes',s.booking_interval_minutes,
      'version',s.version) from public.scheduling_practice s),
    'providers',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,
        'credentials',p.credentials,'bookable',p.bookable,'version',p.version,
        'profileVersion',p.profile_version,'hoursVersion',p.hours_version,'typesVersion',p.types_version,
        'sortOrder',p.sort_order,
        -- The week in force from today and any planned from a later day: rows ending before today are history.
        'hours',coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'locationId',h.location_id,
            'weekday',h.weekday,'openMinute',h.open_minute,'closeMinute',h.close_minute,
            'validFrom',h.valid_from,'validTo',h.valid_to,'followsOffice',h.follows_office)
            order by h.weekday,h.open_minute,h.valid_from,h.id)
          from public.provider_hours h where h.provider_id=p.id and (h.valid_to is null or h.valid_to>=v_today)),'[]'::jsonb),
        'timeOff',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'startsAt',e.starts_at,'endsAt',e.ends_at,
            'locationId',e.location_id,'reason',e.reason,
            'allDay',(e.starts_at at time zone 'America/New_York')::time=time '00:00'
              and (e.ends_at at time zone 'America/New_York')::time=time '00:00') order by e.starts_at,e.id)
          from public.provider_time_exceptions e
          where e.provider_id=p.id and e.kind='unavailable' and e.reason is not null and e.ends_at>v_now),'[]'::jsonb),
        'typeIds',coalesce((select jsonb_agg(x.appointment_type_id order by t.sort_order,t.id)
          from public.appointment_type_providers x join public.appointment_types t on t.id=x.appointment_type_id
          where x.provider_id=p.id and t.archived_at is null),'[]'::jsonb))
      order by p.sort_order,lower(p.name),p.id)
      from public.scheduling_providers p where p.active),'[]'::jsonb),
    'retiredProviders',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,
        'credentials',p.credentials,'profileVersion',p.profile_version) order by lower(p.name),p.id)
      from public.scheduling_providers p where not p.active),'[]'::jsonb),
    'types',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'icon',t.icon,
        'description',t.description,'durationMinutes',t.duration_minutes,
        'bufferBeforeMinutes',t.buffer_before_minutes,'bufferAfterMinutes',t.buffer_after_minutes,
        'active',t.active,'version',t.version,'sortOrder',t.sort_order,
        'providerIds',coalesce((select jsonb_agg(x.provider_id order by p.sort_order,p.id)
          from public.appointment_type_providers x join public.scheduling_providers p on p.id=x.provider_id
          where x.appointment_type_id=t.id and p.active),'[]'::jsonb),
        'used',exists(select 1 from public.appointments a where a.appointment_type_id=t.id))
      order by t.sort_order,lower(t.name),t.id)
      from public.appointment_types t where t.archived_at is null),'[]'::jsonb),
    'locations',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'version',l.version,
        'detailsVersion',l.details_version,
        'street',l.street,'city',l.city,'region',l.region,'postal',l.postal,'mapsQuery',l.maps_query,
        'requestLocation',l.request_location,
        'hours',coalesce((select jsonb_agg(jsonb_build_object('weekday',h.weekday,
            'openMinute',h.open_minute,'closeMinute',h.close_minute) order by h.weekday)
          from public.location_hours h where h.location_id=l.id),'[]'::jsonb),
        'closures',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'closedOn',c.closed_on,'note',c.note)
            order by c.closed_on)
          from public.location_closures c where c.location_id=l.id and c.closed_on>=v_today),'[]'::jsonb),
        'providerIds',coalesce((select jsonb_agg(p.id order by p.sort_order,p.id)
          from public.scheduling_providers p where p.active and exists(select 1 from public.provider_hours h
            where h.provider_id=p.id and h.location_id=l.id and (h.valid_to is null or h.valid_to>=v_today))),'[]'::jsonb))
      order by l.name,l.id)
      from public.scheduling_locations l where l.active),'[]'::jsonb),
    'retiredLocations',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,
        'detailsVersion',l.details_version) order by l.name,l.id)
      from public.scheduling_locations l where not l.active),'[]'::jsonb),
    'needsNewTime',coalesce((
      with schedules as (
        select p.id,public.portal_provider_schedule(p.id) as schedule
        from public.scheduling_providers p where p.active
          and exists(select 1 from public.appointments a where a.provider_id=p.id
            and a.status in ('scheduled','checked_in') and a.starts_at>v_now)
      )
      select jsonb_agg(jsonb_build_object('id',a.id,'version',a.version,'startsAt',a.starts_at,
          'endsAt',a.ends_at,'date',(a.starts_at at time zone 'America/New_York')::date,
          'appointmentType',t.name,'appointmentTypeIcon',t.icon,
          'providerId',a.provider_id,'providerName',p.name,'locationId',a.location_id,'locationName',l.name,
          'patientName',pt.name,'patientListName',(regexp_match(pt.name,'(\S+)$'))[1],
          'reason',case when closed.found then 'office_closed' when away.found then 'time_off'
            else 'outside_hours' end)
        order by a.starts_at,a.id)
      from public.appointments a
      join schedules s on s.id=a.provider_id
      join public.scheduling_providers p on p.id=a.provider_id
      join public.scheduling_locations l on l.id=a.location_id and l.active
      join public.appointment_types t on t.id=a.appointment_type_id
      join public.patients pt on pt.id=a.patient_id
      cross join lateral (select exists(select 1 from public.location_closures c where c.location_id=a.location_id
        and c.closed_on=(a.starts_at at time zone 'America/New_York')::date) as found) closed
      cross join lateral (select exists(select 1 from public.provider_time_exceptions e
        where e.provider_id=a.provider_id and e.kind='unavailable' and e.reason is not null
        and (e.location_id is null or e.location_id=a.location_id)
        and e.starts_at<a.reserved_until and e.ends_at>a.reserved_from) as found) away
      where a.status in ('scheduled','checked_in') and a.starts_at>v_now
      and (closed.found or not public.portal_schedule_allows(a.location_id,a.reserved_from,a.reserved_until,
        s.schedule->'hours',s.schedule->'exceptions'))),'[]'::jsonb))
  into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_scheduling_settings(p_actor_id uuid) from public, anon, authenticated;
grant execute on function public.portal_scheduling_settings(p_actor_id uuid) to service_role;

create function public.portal_scheduling_catalog(
  p_actor_id uuid, p_entity text, p_query text default '', p_active boolean default true,
  p_limit integer default 50, p_after_name text default null, p_after_id uuid default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_pattern text; v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_entity is null or p_entity not in ('provider','location','appointment_type')
    or p_query is null or char_length(p_query)>120 or p_limit is null or p_limit not between 1 and 100
    or ((p_after_name is null)<>(p_after_id is null)) or char_length(p_after_name) not between 1 and 120 then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  v_pattern:='%'||replace(replace(replace(lower(btrim(p_query)),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  with catalog as not materialized (
    select id,name,active,version,to_jsonb(p)-array['created_by','updated_by'] record
      from public.scheduling_providers p where p_entity='provider'
    union all select id,name,active,version,to_jsonb(l)-array['created_by','updated_by']
      from public.scheduling_locations l where p_entity='location'
    union all select id,name,active,version,to_jsonb(t)-array['created_by','updated_by']
      from public.appointment_types t where p_entity='appointment_type'
  ), matching as not materialized (
    select * from catalog where (p_active is null or active=p_active) and lower(name) like v_pattern escape E'\\'
  ), page as (
    select * from matching where p_after_id is null or (lower(name),id)>(lower(p_after_name),p_after_id)
    order by lower(name),id limit p_limit+1
  ), visible as (select * from page order by lower(name),id limit p_limit)
  select jsonb_build_object('ok',true,'entity',p_entity,'total',(select count(*) from matching),
    'items',coalesce((select jsonb_agg(record order by lower(name),id) from visible),'[]'::jsonb),
    'next',case when (select count(*) from page)>p_limit then
      (select jsonb_build_object('name',name,'id',id) from visible order by lower(name) desc,id desc limit 1) else null end)
    into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_scheduling_catalog(p_actor_id uuid, p_entity text, p_query text, p_active boolean, p_limit integer, p_after_name text, p_after_id uuid) from public, anon, authenticated;
grant execute on function public.portal_scheduling_catalog(p_actor_id uuid, p_entity text, p_query text, p_active boolean, p_limit integer, p_after_name text, p_after_id uuid) to service_role;

create function public.portal_read_scheduling_config(
  p_actor_id uuid,p_entity text,p_id uuid,p_history_before bigint default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_record jsonb; v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_entity is null or p_entity not in ('provider','location','appointment_type') or p_id is null
    or (p_history_before is not null and p_history_before not between 1 and 9007199254740991) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if p_entity='provider' then v_record:=public.portal_provider_schedule(p_id);
  elsif p_entity='location' then select to_jsonb(l) into v_record from public.scheduling_locations l where id=p_id;
  else select to_jsonb(t) into v_record from public.appointment_types t where id=p_id;
  end if;
  if v_record is null then return jsonb_build_object('ok',false,'code','not_found'); end if;
  with page as (
    select * from public.scheduling_changes where entity=p_entity and entity_id=p_id
      and (p_history_before is null or version<p_history_before) order by version desc limit 51
  ), visible as (select * from page order by version desc limit 50)
  select jsonb_build_object('ok',true,'entity',p_entity,'record',v_record,
    'history',jsonb_build_object('total',(select count(*) from public.scheduling_changes where entity=p_entity and entity_id=p_id),
      'items',coalesce((select jsonb_agg(to_jsonb(v) order by version desc) from visible v),'[]'::jsonb),
      'nextVersion',case when (select count(*) from page)>50 then (select min(version) from visible) else null end)) into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_read_scheduling_config(p_actor_id uuid, p_entity text, p_id uuid, p_history_before bigint) from public, anon, authenticated;
grant execute on function public.portal_read_scheduling_config(p_actor_id uuid, p_entity text, p_id uuid, p_history_before bigint) to service_role;

create or replace function public.portal_available_appointment_slots(
  p_actor_id uuid,p_provider_id uuid,p_location_id uuid,p_date date,
  p_appointment_type_id uuid default null,p_patient_id uuid default null,
  p_appointment_id uuid default null,p_interval_minutes integer default 15
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_current public.appointments%rowtype;
  v_type public.appointment_types%rowtype;
  v_schedule jsonb;
  v_patient_id uuid:=p_patient_id;
  v_duration integer;
  v_before integer;
  v_after integer;
  v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_provider_id is null or p_location_id is null or p_date is null or not isfinite(p_date)
    or p_date<date '0001-01-01' or p_date>=date '9999-12-31'
    or p_interval_minutes is null or p_interval_minutes not in (5,10,15,30,60)
    or (p_appointment_id is null and p_appointment_type_id is null) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if p_appointment_id is not null then
    select * into v_current from public.appointments where id=p_appointment_id;
    if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
    if v_current.status<>'scheduled' then return jsonb_build_object('ok',false,'code','illegal_transition'); end if;
    if p_patient_id is not null and p_patient_id<>v_current.patient_id then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_patient_id:=v_current.patient_id;
  end if;
  if v_patient_id is not null then
    if not exists(select 1 from public.patients where id=v_patient_id) then
      return jsonb_build_object('ok',false,'code','patient_not_found');
    end if;
    if exists(select 1 from public.patients where id=v_patient_id and archived_at is not null) then
      return jsonb_build_object('ok',false,'code','patient_archived');
    end if;
  end if;
  select * into v_type from public.appointment_types
    where id=coalesce(p_appointment_type_id,v_current.appointment_type_id) and active;
  if not found then return jsonb_build_object('ok',false,'code','type_unavailable'); end if;
  if p_appointment_type_id is null then
    v_duration:=v_current.duration_minutes; v_before:=v_current.buffer_before_minutes; v_after:=v_current.buffer_after_minutes;
  else
    v_duration:=v_type.duration_minutes; v_before:=v_type.buffer_before_minutes; v_after:=v_type.buffer_after_minutes;
  end if;
  if not exists(select 1 from public.scheduling_providers where id=p_provider_id and active) then
    return jsonb_build_object('ok',false,'code','provider_unavailable');
  end if;
  if not exists(select 1 from public.scheduling_providers where id=p_provider_id and bookable) then
    return jsonb_build_object('ok',false,'code','provider_not_bookable');
  end if;
  if not exists(select 1 from public.appointment_type_providers
    where appointment_type_id=v_type.id and provider_id=p_provider_id) then
    return jsonb_build_object('ok',false,'code','provider_not_eligible');
  end if;
  if not exists(select 1 from public.scheduling_locations where id=p_location_id and active) then
    return jsonb_build_object('ok',false,'code','location_unavailable');
  end if;
  v_schedule:=public.portal_provider_schedule(p_provider_id);
  with candidates as (
    select instant,instant at time zone 'America/New_York' as wall_time,
      count(*) over(partition by instant at time zone 'America/New_York') as occurrences
    from generate_series(p_date::timestamp at time zone 'America/New_York',
      ((p_date+1)::timestamp at time zone 'America/New_York') - interval '1 minute',
      make_interval(mins=>p_interval_minutes)) as instant
  ), ranges as (
    select instant,wall_time,instant+make_interval(mins=>v_duration) as ends_at,
      instant-make_interval(mins=>v_before) as reserved_from,
      instant+make_interval(mins=>v_duration+v_after) as reserved_until
    from candidates where occurrences=1 and instant>statement_timestamp()
  ), available as (
    -- A closed office day has no openings.
    select * from ranges r where not exists(select 1 from public.location_closures
        where location_id=p_location_id and closed_on=p_date)
      and public.portal_schedule_allows(p_location_id,r.reserved_from,r.reserved_until,
      v_schedule->'hours',v_schedule->'exceptions')
      and not exists(select 1 from public.appointments a where a.provider_id=p_provider_id
        and a.status<>'cancelled' and a.id is distinct from p_appointment_id
        and tstzrange(a.reserved_from,a.reserved_until,'[)')&&tstzrange(r.reserved_from,r.reserved_until,'[)'))
      and (v_patient_id is null or not exists(select 1 from public.appointments a where a.patient_id=v_patient_id
        and a.status<>'cancelled' and a.id is distinct from p_appointment_id
        and tstzrange(a.starts_at,a.ends_at,'[)')&&tstzrange(r.instant,r.ends_at,'[)')))
  ) select jsonb_build_object('ok',true,'observedAt',statement_timestamp(),'date',p_date,'timeZone','America/New_York',
    'appointmentTypeId',v_type.id,'expectedTypeVersion',v_type.version,
    'durationMinutes',v_duration,'bufferBeforeMinutes',v_before,'bufferAfterMinutes',v_after,
    'preservesBookedDuration',p_appointment_type_id is null,'patientChecked',v_patient_id is not null,
    'slots',coalesce((select jsonb_agg(jsonb_build_object('startsAt',instant,'endsAt',ends_at,
      'time',to_char(wall_time,'HH24:MI')) order by instant) from available),'[]'::jsonb)) into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_available_appointment_slots(p_actor_id uuid, p_provider_id uuid, p_location_id uuid, p_date date, p_appointment_type_id uuid, p_patient_id uuid, p_appointment_id uuid, p_interval_minutes integer) from public, anon, authenticated;
grant execute on function public.portal_available_appointment_slots(p_actor_id uuid, p_provider_id uuid, p_location_id uuid, p_date date, p_appointment_type_id uuid, p_patient_id uuid, p_appointment_id uuid, p_interval_minutes integer) to service_role;

-- Whether a booked appointment can move to a candidate provider, location and start. The Day view
-- asks while a card is dragged over an open time; reschedule still enforces every rule itself.
-- The duration and buffers stay the appointment's own, as a reschedule keeps them.
create function public.portal_can_place_appointment(
  p_actor_id uuid,p_appointment_id uuid,p_provider_id uuid,p_location_id uuid,p_starts_at timestamptz
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_current public.appointments%rowtype;
  v_schedule jsonb;
  v_ends_at timestamptz;
  v_reserved_from timestamptz;
  v_reserved_until timestamptz;
  v_conflict uuid;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_appointment_id is null or p_provider_id is null or p_location_id is null or p_starts_at is null
    or not isfinite(p_starts_at) or p_starts_at<timestamptz '2000-01-01 00:00:00+00'
    or p_starts_at>=timestamptz '9999-01-01 00:00:00+00' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  select * into v_current from public.appointments where id=p_appointment_id;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  if v_current.status<>'scheduled' or v_current.starts_at<=statement_timestamp() then
    return jsonb_build_object('ok',false,'code','illegal_transition');
  end if;
  if not exists(select 1 from public.scheduling_providers where id=p_provider_id and active)
    or not exists(select 1 from public.scheduling_locations where id=p_location_id and active) then
    return jsonb_build_object('ok',false,'code','not_found');
  end if;
  v_ends_at:=p_starts_at+make_interval(mins=>v_current.duration_minutes);
  v_reserved_from:=p_starts_at-make_interval(mins=>v_current.buffer_before_minutes);
  v_reserved_until:=v_ends_at+make_interval(mins=>v_current.buffer_after_minutes);
  if p_starts_at<=statement_timestamp() then
    return jsonb_build_object('ok',true,'placeable',false,'refusal','in_past');
  end if;
  if exists(select 1 from public.location_closures where location_id=p_location_id
    and closed_on=(p_starts_at at time zone 'America/New_York')::date) then
    return jsonb_build_object('ok',true,'placeable',false,'refusal','closed_day');
  end if;
  if not exists(select 1 from public.scheduling_providers where id=p_provider_id and bookable)
    or not exists(select 1 from public.appointment_type_providers
      where appointment_type_id=v_current.appointment_type_id and provider_id=p_provider_id) then
    return jsonb_build_object('ok',true,'placeable',false,'refusal','type_not_offered');
  end if;
  v_schedule:=public.portal_provider_schedule(p_provider_id);
  if not public.portal_schedule_allows(p_location_id,v_reserved_from,v_reserved_until,
    v_schedule->'hours',v_schedule->'exceptions') then
    return jsonb_build_object('ok',true,'placeable',false,'refusal','outside_hours');
  end if;
  select a.id into v_conflict from public.appointments a
    where a.provider_id=p_provider_id and a.status<>'cancelled' and a.id<>p_appointment_id
      and tstzrange(a.reserved_from,a.reserved_until,'[)')&&tstzrange(v_reserved_from,v_reserved_until,'[)')
    order by a.starts_at limit 1;
  if v_conflict is not null then
    return jsonb_build_object('ok',true,'placeable',false,'refusal','slot_booked','conflictId',v_conflict);
  end if;
  return jsonb_build_object('ok',true,'placeable',true,'startsAt',p_starts_at,'endsAt',v_ends_at);
end;
$$;
revoke execute on function public.portal_can_place_appointment(p_actor_id uuid, p_appointment_id uuid, p_provider_id uuid, p_location_id uuid, p_starts_at timestamp with time zone) from public, anon, authenticated;
grant execute on function public.portal_can_place_appointment(p_actor_id uuid, p_appointment_id uuid, p_provider_id uuid, p_location_id uuid, p_starts_at timestamp with time zone) to service_role;

create or replace function public.portal_execute_appointment_command(
  p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_staff public.staff_profiles%rowtype;
  v_receipt public.scheduling_command_receipts%rowtype;
  v_current public.appointments%rowtype;
  v_target public.appointments%rowtype;
  v_latest public.scheduling_changes%rowtype;
  v_type public.appointment_types%rowtype;
  v_kind text;
  v_id uuid;
  v_patient_id uuid;
  v_source_id uuid;
  v_version bigint;
  v_type_version bigint;
  v_before jsonb;
  v_schedule jsonb;
  v_now timestamptz;
  v_needs_reservation boolean;
  v_change_id uuid;
  v_compensates uuid;
  v_constraint text;
  v_result jsonb;
  v_request public.requests%rowtype;
  v_request_version bigint;
  v_request_before jsonb;
  v_request_after_version bigint;
  v_request_transition_id uuid;
  v_request_result jsonb;
  v_call_again_at timestamptz;
  v_request_outcome text;
  v_managed boolean;
  v_sync_request boolean;
begin
  select * into v_staff from public.staff_profiles
    where user_id=p_actor_id and active and onboarded_at is not null for share;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_command) is distinct from 'object' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wgi:scheduling:'||p_idempotency_key::text,0));
  select * into v_receipt from public.scheduling_command_receipts where idempotency_key=p_idempotency_key;
  if found then
    if v_receipt.actor_id<>p_actor_id or v_receipt.fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','idempotency_conflict');
    end if;
    return v_receipt.result;
  end if;
  v_kind:=p_command->>'kind';
  if v_kind is null or v_kind not in ('book','reschedule','cancel','check_in','complete','no_show','undo') then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if v_kind='book' then
    if not (p_command ?& array['patientId','providerId','locationId','appointmentTypeId','expectedTypeVersion','sourceRequestId','startsAt'])
      or p_command-array['kind','patientId','providerId','locationId','appointmentTypeId','expectedTypeVersion','sourceRequestId','startsAt','requestVersion']<>'{}'::jsonb
      or jsonb_typeof(p_command->'patientId') is distinct from 'string'
      or jsonb_typeof(p_command->'sourceRequestId') not in ('string','null') then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_patient_id:=(p_command->>'patientId')::uuid;
    v_source_id:=(p_command->>'sourceRequestId')::uuid;
    v_managed:=v_source_id is not null;
  else
    if not (p_command ?& array['id','expectedVersion'])
      or jsonb_typeof(p_command->'id') is distinct from 'string'
      or jsonb_typeof(p_command->'expectedVersion') is distinct from 'number' then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_id:=(p_command->>'id')::uuid;
    v_version:=(p_command->>'expectedVersion')::bigint;
    if v_version not between 1 and 9007199254740991 then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    if (v_kind='reschedule' and (not (p_command ?& array['providerId','locationId','appointmentTypeId','expectedTypeVersion','startsAt','reason'])
        or p_command-array['kind','id','expectedVersion','providerId','locationId','appointmentTypeId','expectedTypeVersion','startsAt','reason','requestVersion']<>'{}'::jsonb))
      or (v_kind='cancel' and (not (p_command ? 'reason') or p_command-array['kind','id','expectedVersion','reason','requestVersion','callAgainAt','requestOutcome']<>'{}'::jsonb))
      or (v_kind in ('check_in','complete','no_show','undo') and p_command-array['kind','id','expectedVersion','requestVersion']<>'{}'::jsonb) then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    select patient_id,source_request_id,request_workflow_managed into v_patient_id,v_source_id,v_managed from public.appointments where id=v_id;
    if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  end if;
  if (p_command ? 'requestVersion' and jsonb_typeof(p_command->'requestVersion') not in ('number','null'))
    or ((p_command->>'requestVersion') is not null and (p_command->>'requestVersion') !~ '^[1-9][0-9]*$') then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  v_request_version:=(p_command->>'requestVersion')::bigint;
  if v_request_version is not null and v_request_version not between 1 and 9007199254740990 then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  -- Match request-linking lock order before touching an appointment that may lose its source link.
  if v_source_id is not null then
    select * into v_request from public.requests where id=v_source_id for update;
    if v_kind='book' and not exists(select 1 from public.patient_request_links
      where request_id=v_source_id and patient_id=v_patient_id) then
      return jsonb_build_object('ok',false,'code','request_link_conflict');
    end if;
    if v_kind='book' and exists(select 1 from public.appointments
      where source_request_id=v_source_id and status<>'cancelled') then
      return jsonb_build_object('ok',false,'code','request_already_booked');
    end if;
  end if;
  v_sync_request:=v_source_id is not null and v_request.id is not null and v_managed
    and v_kind in ('book','reschedule','cancel','undo');
  if v_sync_request then
    if v_request_version is null then return jsonb_build_object('ok',false,'code','request_version_required'); end if;
    if v_request.version<>v_request_version then
      return jsonb_build_object('ok',false,'code','request_stale_version','currentVersion',v_request.version);
    end if;
    if (v_kind='book' and v_request.status not in ('new','contacted'))
      or (v_kind in ('reschedule','cancel') and v_request.status<>'booked') then
      return jsonb_build_object('ok',false,'code','request_not_actionable');
    end if;
  elsif v_request_version is not null then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  -- Serialize this patient's own appointment changes before taking any appointment row lock.
  perform pg_advisory_xact_lock(hashtextextended('wgi:scheduling:patient:'||v_patient_id::text,0));
  if v_kind<>'book' then
    select * into v_current from public.appointments where id=v_id for update;
    if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
    if v_current.version<>v_version then
      return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_current.version);
    end if;
    v_before:=to_jsonb(v_current); v_target:=v_current;
  end if;
  v_now:=clock_timestamp();
  if v_kind in ('book','reschedule') then
    if jsonb_typeof(p_command->'providerId') is distinct from 'string'
      or jsonb_typeof(p_command->'locationId') is distinct from 'string'
      or jsonb_typeof(p_command->'startsAt') is distinct from 'string'
      or (p_command->>'startsAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
      or jsonb_typeof(p_command->'appointmentTypeId') not in ('string','null')
      or jsonb_typeof(p_command->'expectedTypeVersion') not in ('number','null') then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_target.provider_id:=(p_command->>'providerId')::uuid;
    v_target.location_id:=(p_command->>'locationId')::uuid;
    v_target.starts_at:=(p_command->>'startsAt')::timestamptz;
    v_type_version:=(p_command->>'expectedTypeVersion')::bigint;
    if ((p_command->>'appointmentTypeId') is null) <> (v_type_version is null)
      or (v_kind='book' and v_type_version is null)
      or v_type_version not between 1 and 9007199254740991
      or date_trunc('minute',v_target.starts_at)<>v_target.starts_at or not isfinite(v_target.starts_at) then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    if v_kind='reschedule' and v_current.status<>'scheduled' then
      return jsonb_build_object('ok',false,'code','illegal_transition');
    end if;
    if v_target.starts_at<=v_now then return jsonb_build_object('ok',false,'code','appointment_in_past'); end if;
    v_target.reason:=p_command->>'reason';
    if v_kind='book' then
      v_target.id:=gen_random_uuid(); v_target.patient_id:=v_patient_id;
      v_target.source_request_id:=v_source_id; v_target.request_workflow_managed:=v_managed; v_target.status:='scheduled';
      v_target.version:=1; v_target.created_at:=v_now; v_target.created_by:=p_actor_id;
    end if;
  elsif v_kind='undo' then
    select * into v_latest from public.scheduling_changes
      where entity='appointment' and entity_id=v_id and version=v_current.version;
    if not found or v_latest.command='undo' or v_latest.occurred_at < v_now-interval '15 minutes' then
      return jsonb_build_object('ok',false,'code','undo_unavailable');
    end if;
    if v_sync_request and v_latest.request_after_version is not null
      and (v_latest.request_id is distinct from v_source_id or v_request.version<>v_latest.request_after_version) then
      return jsonb_build_object('ok',false,'code','request_undo_unavailable');
    end if;
    -- Arrival and visit outcomes do not mutate the intake workflow.
    if v_sync_request and v_latest.request_after_version is null then v_sync_request:=false; end if;
    v_compensates:=v_latest.id;
    if v_latest.before_record is null then
      v_target.status:='cancelled'; v_target.reason:='Booking undone';
    else
      v_target:=jsonb_populate_record(null::public.appointments,v_latest.before_record);
      -- Cleanup and an explicit unlink are independent; Undo must not recreate an expired link.
      v_target.source_request_id:=v_current.source_request_id;
    end if;
  elsif v_kind='cancel' then
    if v_current.status not in ('scheduled','checked_in') then
      return jsonb_build_object('ok',false,'code','illegal_transition');
    end if;
    if jsonb_typeof(p_command->'reason') is distinct from 'string' then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_target.status:='cancelled'; v_target.reason:=p_command->>'reason';
  elsif v_kind='check_in' then
    if v_current.status<>'scheduled'
      or (v_current.starts_at at time zone 'America/New_York')::date<>(v_now at time zone 'America/New_York')::date then
      return jsonb_build_object('ok',false,'code','illegal_transition');
    end if;
    v_target.status:='checked_in'; v_target.reason:=null;
  elsif v_kind='complete' then
    if v_current.status<>'checked_in' then return jsonb_build_object('ok',false,'code','illegal_transition'); end if;
    v_target.status:='completed'; v_target.reason:=null;
  else
    if v_current.status<>'scheduled' or v_current.starts_at>v_now then
      return jsonb_build_object('ok',false,'code','illegal_transition');
    end if;
    v_target.status:='no_show'; v_target.reason:=null;
  end if;
  if (v_target.reason is not null and (char_length(v_target.reason) not between 1 and 500 or v_target.reason<>btrim(v_target.reason)))
    or (v_kind='reschedule' and jsonb_typeof(p_command->'reason') not in ('string','null')) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if v_kind='cancel' then
    if (p_command ? 'callAgainAt' and jsonb_typeof(p_command->'callAgainAt') not in ('string','null'))
      or (p_command ? 'requestOutcome' and jsonb_typeof(p_command->'requestOutcome') not in ('string','null'))
      or coalesce(p_command->>'requestOutcome','call_again') not in ('call_again','close') then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_request_outcome:=p_command->>'requestOutcome';
    -- A request-linked cancel says what becomes of the request: call the patient again on a
    -- date, or close it. Closing carries no call-again date.
    if v_sync_request and v_request_outcome='close' then
      if (p_command->>'callAgainAt') is not null then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
    elsif v_sync_request then
      v_request_outcome:='call_again';
      if (p_command->>'callAgainAt') is null then
        return jsonb_build_object('ok',false,'code','request_follow_up_required');
      end if;
      if (p_command->>'callAgainAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$' then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_call_again_at:=(p_command->>'callAgainAt')::timestamptz;
      if not isfinite(v_call_again_at) or v_call_again_at<=v_now
        or (v_call_again_at at time zone 'America/New_York')::time<>time '08:00:00' then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
    elsif (p_command->>'callAgainAt') is not null or v_request_outcome is not null then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
  end if;
  -- A provider's reservation is shared across locations. Sort locks for provider changes and Undo.
  perform 1 from public.scheduling_providers where id in (v_current.provider_id,v_target.provider_id)
    order by id for update;
  v_needs_reservation:=v_kind in ('book','reschedule') or (v_kind='undo' and v_target.status<>'cancelled'
    and (v_current.status='cancelled' or v_current.provider_id<>v_target.provider_id
      or v_current.location_id<>v_target.location_id or v_current.reserved_from<>v_target.reserved_from
      or v_current.reserved_until<>v_target.reserved_until));
  if v_needs_reservation then
    if not exists(select 1 from public.scheduling_providers where id=v_target.provider_id and active) then
      return jsonb_build_object('ok',false,'code','provider_unavailable');
    end if;
    perform 1 from public.scheduling_locations where id=v_target.location_id and active for share;
    if not found then return jsonb_build_object('ok',false,'code','location_unavailable'); end if;
    perform 1 from public.patients where id=v_patient_id for share;
    if not found then return jsonb_build_object('ok',false,'code','patient_not_found'); end if;
    if v_kind in ('book','reschedule') and exists(select 1 from public.patients where id=v_patient_id and archived_at is not null) then
      return jsonb_build_object('ok',false,'code','patient_archived');
    end if;
    if v_kind in ('book','reschedule') and v_type_version is not null then
      select * into v_type from public.appointment_types
        where id=(p_command->>'appointmentTypeId')::uuid and active for share;
      if not found then return jsonb_build_object('ok',false,'code','type_unavailable'); end if;
      if v_type.version<>v_type_version then
        return jsonb_build_object('ok',false,'code','type_changed','currentVersion',v_type.version);
      end if;
      v_target.appointment_type_id:=v_type.id; v_target.duration_minutes:=v_type.duration_minutes;
      v_target.buffer_before_minutes:=v_type.buffer_before_minutes;
      v_target.buffer_after_minutes:=v_type.buffer_after_minutes;
    elsif v_kind='reschedule' then
      perform 1 from public.appointment_types where id=v_target.appointment_type_id and active for share;
      if not found then return jsonb_build_object('ok',false,'code','type_unavailable'); end if;
    end if;
    -- Settings narrow who can be booked: a provider an admin took off booking, a provider who
    -- does not see the type, and a day the office is closed are refused at booking and rescheduling.
    if v_kind in ('book','reschedule') then
      if not exists(select 1 from public.scheduling_providers where id=v_target.provider_id and bookable) then
        return jsonb_build_object('ok',false,'code','provider_not_bookable');
      end if;
      if not exists(select 1 from public.appointment_type_providers
        where appointment_type_id=v_target.appointment_type_id and provider_id=v_target.provider_id) then
        return jsonb_build_object('ok',false,'code','provider_not_eligible');
      end if;
      if exists(select 1 from public.location_closures where location_id=v_target.location_id
        and closed_on=(v_target.starts_at at time zone 'America/New_York')::date) then
        return jsonb_build_object('ok',false,'code','location_closed');
      end if;
    end if;
    v_target.ends_at:=v_target.starts_at+make_interval(mins=>v_target.duration_minutes);
    v_target.reserved_from:=v_target.starts_at-make_interval(mins=>v_target.buffer_before_minutes);
    v_target.reserved_until:=v_target.ends_at+make_interval(mins=>v_target.buffer_after_minutes);
    if v_target.reserved_until>=timestamptz '10000-01-01 00:00:00+00' then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_schedule:=public.portal_provider_schedule(v_target.provider_id);
    if not public.portal_schedule_allows(v_target.location_id,v_target.reserved_from,v_target.reserved_until,
      v_schedule->'hours',v_schedule->'exceptions') then
      return jsonb_build_object('ok',false,'code','time_unavailable');
    end if;
  end if;
  v_now:=clock_timestamp();
  if v_kind in ('book','reschedule') and v_target.starts_at<=v_now then
    return jsonb_build_object('ok',false,'code','appointment_in_past');
  end if;
  if v_kind='undo' and v_latest.occurred_at<v_now-interval '15 minutes' then
    return jsonb_build_object('ok',false,'code','undo_unavailable');
  end if;
  if v_call_again_at is not null and v_call_again_at<=v_now then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  v_target.updated_at:=v_now; v_target.updated_by:=p_actor_id;
  if v_kind='book' then
    insert into public.appointments select (v_target).* returning * into v_current;
  else
    update public.appointments set provider_id=v_target.provider_id,location_id=v_target.location_id,
      appointment_type_id=v_target.appointment_type_id,starts_at=v_target.starts_at,ends_at=v_target.ends_at,
      duration_minutes=v_target.duration_minutes,buffer_before_minutes=v_target.buffer_before_minutes,
      buffer_after_minutes=v_target.buffer_after_minutes,reserved_from=v_target.reserved_from,
      reserved_until=v_target.reserved_until,status=v_target.status,reason=v_target.reason,
      version=version+1,updated_at=v_now,updated_by=p_actor_id where id=v_id returning * into v_current;
  end if;
  v_id:=v_current.id;
  if v_sync_request then
    -- Retain only workflow state, never the temporary request's contact or note fields.
    v_request_before:=jsonb_build_object('state',v_request.status,'callAgainAt',v_request.follow_up_at,
      'bookingConfirmedAt',v_request.record_handoff_at,'appointmentAt',v_request.appointment_at,
      'closedAt',v_request.closed_at,'closureReason',v_request.closure_reason,
      'closureDisposition',v_request.closure_disposition,'closureProvenance',v_request.closure_provenance,
      'legacyReviewRequired',v_request.legacy_review_required);
    if v_kind='cancel' and v_request_outcome='close' then
      v_request_result:=public.portal_apply_request_command(v_staff.email,v_source_id,v_request.version,
        p_idempotency_key,p_fingerprint,jsonb_build_object('command','close_request','state','closed',
          'callAgainAt',null,'bookingConfirmedAt',null,'appointmentAt',null,'closedAt',v_now,
          'closureReason','wont_schedule','legacyReviewRequired',false,'reasonCode','wont_schedule',
          'occurredAt',v_now),null,null);
    elsif v_kind in ('book','cancel') then
      v_request_result:=public.portal_apply_request_command(v_staff.email,v_source_id,v_request.version,
        p_idempotency_key,p_fingerprint,jsonb_build_object(
          'command',case when v_kind='book' then 'confirm_booking_handoff' else 'reopen_request' end,
          'state',case when v_kind='book' then 'booked' else 'contacted' end,
          'callAgainAt',case when v_kind='cancel' then v_call_again_at else null end,
          'bookingConfirmedAt',case when v_kind='book' then v_now else null end,
          'appointmentAt',case when v_kind='book' then v_current.starts_at else null end,
          'closedAt',null,'closureReason',null,'legacyReviewRequired',false,'reasonCode',null,'occurredAt',v_now),null,null);
    elsif v_kind='undo' and v_latest.request_transition_id is not null then
      v_request_result:=public.portal_apply_request_command(v_staff.email,v_source_id,v_request.version,
        p_idempotency_key,p_fingerprint,jsonb_build_object('command','undo_latest_transition','occurredAt',v_now),
        null,v_latest.request_transition_id);
    elsif v_kind='reschedule' then
      update public.requests set appointment_at=v_current.starts_at,version=version+1 where id=v_source_id;
      v_request_result:=jsonb_build_object('ok',true);
    elsif v_kind='undo' then
      update public.requests set status=v_latest.request_before->>'state',
        follow_up_at=(v_latest.request_before->>'callAgainAt')::timestamptz,
        record_handoff_at=(v_latest.request_before->>'bookingConfirmedAt')::timestamptz,
        appointment_at=(v_latest.request_before->>'appointmentAt')::timestamptz,
        closed_at=(v_latest.request_before->>'closedAt')::timestamptz,
        closure_reason=v_latest.request_before->>'closureReason',
        closure_disposition=v_latest.request_before->>'closureDisposition',
        closure_provenance=v_latest.request_before->>'closureProvenance',
        legacy_review_required=(v_latest.request_before->>'legacyReviewRequired')::boolean,
        version=version+1 where id=v_source_id;
      v_request_result:=jsonb_build_object('ok',true);
    end if;
    if (v_request_result->>'ok')::boolean is distinct from true then
      -- An exception rolls back the appointment, request, audit, and receipts together.
      raise exception using errcode='P2001',message='Request workflow rejected the appointment change';
    end if;
    select * into v_request from public.requests where id=v_source_id;
    v_request_after_version:=v_request.version;
    select id into v_request_transition_id from public.request_transitions
      where request_id=v_source_id and resulting_version=v_request.version;
    if v_request_transition_id is null then
      insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
        values(v_staff.email,'request.appointment_change','requests',v_source_id,'staff',p_idempotency_key,
          jsonb_build_object('command',v_kind,'appointment_id',v_id,'resulting_version',v_request.version),v_now);
    end if;
  end if;
  insert into public.scheduling_changes(entity,entity_id,appointment_id,version,command,before_record,
    after_record,compensates_change_id,actor_id,actor_email,occurred_at,
    request_id,request_before,request_after_version,request_transition_id)
    values('appointment',v_id,v_id,v_current.version,v_kind,v_before,to_jsonb(v_current),
      v_compensates,p_actor_id,v_staff.email,v_now,
      case when v_sync_request then v_source_id else null end,v_request_before,v_request_after_version,v_request_transition_id)
      returning id into v_change_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
    values(v_staff.email,'appointment.'||v_kind,'appointments',v_id,'staff',p_idempotency_key,
      jsonb_build_object('version',v_current.version,'status',v_current.status,'compensates_change_id',v_compensates),v_now);
  v_result:=jsonb_build_object('ok',true,'entity','appointment','id',v_id,'version',v_current.version);
  if v_current.request_workflow_managed and v_request.id is not null then
    v_result:=v_result||jsonb_build_object('request',jsonb_build_object('id',v_request.id,'state',v_request.status,
      'version',v_request.version,'callAgainAt',v_request.follow_up_at,'appointmentAt',v_request.appointment_at));
  end if;
  insert into public.scheduling_command_receipts(idempotency_key,change_id,actor_id,fingerprint,result,created_at)
    values(p_idempotency_key,v_change_id,p_actor_id,p_fingerprint,v_result,v_now);
  return v_result;
exception
  when sqlstate 'P2001' then
    return jsonb_build_object('ok',false,'code','request_transition_rejected');
  when exclusion_violation then
    get stacked diagnostics v_constraint=constraint_name;
    if v_constraint='appointments_provider_no_overlap' then
      return jsonb_build_object('ok',false,'code','provider_conflict');
    elsif v_constraint='appointments_patient_no_overlap' then
      return jsonb_build_object('ok',false,'code','patient_conflict');
    end if;
    raise;
  when unique_violation then
    get stacked diagnostics v_constraint=constraint_name;
    if v_constraint='appointments_active_request_idx' then
      return jsonb_build_object('ok',false,'code','request_already_booked');
    end if;
    raise;
  when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
    return jsonb_build_object('ok',false,'code','invalid_command');
end;
$$;
revoke execute on function public.portal_execute_appointment_command(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) from public, anon, authenticated;
grant execute on function public.portal_execute_appointment_command(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) to service_role;

create function public.portal_list_appointments(
  p_actor_id uuid,p_from timestamptz default null,p_to timestamptz default null,
  p_patient_id uuid default null,p_provider_id uuid default null,p_location_id uuid default null,
  p_statuses text[] default null,p_limit integer default 100,
  p_after_start timestamptz default null,p_after_id uuid default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if ((p_from is null)<>(p_to is null)) or (p_from is null and p_patient_id is null)
    or (p_from is not null and (not isfinite(p_from) or not isfinite(p_to) or p_from>=p_to or p_to-p_from>interval '93 days'))
    or p_limit is null or p_limit not between 1 and 100
    or ((p_after_start is null)<>(p_after_id is null)) or (p_after_start is not null and not isfinite(p_after_start))
    or (p_statuses is not null and (cardinality(p_statuses)=0 or cardinality(p_statuses)>5
      or exists(select 1 from unnest(p_statuses) s where s is null or s not in ('scheduled','checked_in','completed','no_show','cancelled')))) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  with matching as not materialized (
    select * from public.appointments a where (p_from is null or tstzrange(a.starts_at,a.ends_at,'[)')&&tstzrange(p_from,p_to,'[)'))
      and (p_patient_id is null or a.patient_id=p_patient_id) and (p_provider_id is null or a.provider_id=p_provider_id)
      and (p_location_id is null or a.location_id=p_location_id) and (p_statuses is null or a.status=any(p_statuses))
  ), page as (
    select * from matching where p_after_id is null or (starts_at,id)>(p_after_start,p_after_id)
      order by starts_at,id limit p_limit+1
  ), visible as (select * from page order by starts_at,id limit p_limit)
  select jsonb_build_object('ok',true,'observedAt',statement_timestamp(),'total',(select count(*) from matching),
    'items',coalesce((select jsonb_agg(to_jsonb(v)||jsonb_build_object(
      'patient_name',p.name,'provider_name',sp.name,'location_name',l.name,'appointment_type_name',t.name)
      order by v.starts_at,v.id) from visible v join public.patients p on p.id=v.patient_id
      join public.scheduling_providers sp on sp.id=v.provider_id join public.scheduling_locations l on l.id=v.location_id
      join public.appointment_types t on t.id=v.appointment_type_id),'[]'::jsonb),
    'next',case when (select count(*) from page)>p_limit then
      (select jsonb_build_object('startsAt',starts_at,'id',id) from visible order by starts_at desc,id desc limit 1) else null end)
    into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_list_appointments(p_actor_id uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_patient_id uuid, p_provider_id uuid, p_location_id uuid, p_statuses text[], p_limit integer, p_after_start timestamp with time zone, p_after_id uuid) from public, anon, authenticated;
grant execute on function public.portal_list_appointments(p_actor_id uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_patient_id uuid, p_provider_id uuid, p_location_id uuid, p_statuses text[], p_limit integer, p_after_start timestamp with time zone, p_after_id uuid) to service_role;

-- The appointment card's phone row reads the patient's phone with the appointment.
create or replace function public.portal_read_appointment(
  p_actor_id uuid,p_id uuid,p_history_before bigint default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_current public.appointments%rowtype; v_result jsonb; v_latest public.scheduling_changes%rowtype;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_id is null or (p_history_before is not null and p_history_before not between 1 and 9007199254740991) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  select * into v_current from public.appointments where id=p_id;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  select * into v_latest from public.scheduling_changes where entity='appointment' and entity_id=p_id and version=v_current.version;
  with page as (
    select * from public.scheduling_changes where entity='appointment' and entity_id=p_id
      and (p_history_before is null or version<p_history_before) order by version desc limit 51
  ), visible as (select * from page order by version desc limit 50)
  select jsonb_build_object('ok',true,'observedAt',statement_timestamp(),
    'appointment',to_jsonb(v_current)||jsonb_build_object('patient_name',p.name,'patient_phone',p.phone,
      'provider_name',sp.name,'location_name',l.name,'appointment_type_name',t.name),
    'request',(select jsonb_build_object('id',r.id,'state',r.status,'version',r.version,
      'callAgainAt',r.follow_up_at,'appointmentAt',r.appointment_at)
      from public.requests r where r.id=v_current.source_request_id and v_current.request_workflow_managed),
    'undo',case when v_latest.command<>'undo' and v_latest.occurred_at>=statement_timestamp()-interval '15 minutes'
      and (v_current.source_request_id is null or v_latest.request_after_version is null
        or exists(select 1 from public.requests r where r.id=v_latest.request_id and r.version=v_latest.request_after_version)) then
      jsonb_build_object('changeId',v_latest.id,'expiresAt',v_latest.occurred_at+interval '15 minutes') else null end,
    'history',jsonb_build_object('total',(select count(*) from public.scheduling_changes where entity='appointment' and entity_id=p_id),
      'items',coalesce((select jsonb_agg(to_jsonb(v) order by version desc) from visible v),'[]'::jsonb),
      'nextVersion',case when (select count(*) from page)>50 then (select min(version) from visible) else null end))
    into v_result from public.patients p join public.scheduling_providers sp on sp.id=v_current.provider_id
      join public.scheduling_locations l on l.id=v_current.location_id
      join public.appointment_types t on t.id=v_current.appointment_type_id where p.id=v_current.patient_id;
  return v_result;
end;
$$;
revoke execute on function public.portal_read_appointment(p_actor_id uuid, p_id uuid, p_history_before bigint) from public, anon, authenticated;
grant execute on function public.portal_read_appointment(p_actor_id uuid, p_id uuid, p_history_before bigint) to service_role;

CREATE OR REPLACE FUNCTION public.portal_schedule_month_summary(p_actor_id uuid, p_month date, p_location_id uuid DEFAULT NULL::uuid, p_appointment_type_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := statement_timestamp();
  v_today date := (statement_timestamp() at time zone 'America/New_York')::date;
  v_type public.appointment_types%rowtype;
  v_last date;
  v_month_start timestamptz;
  v_month_end timestamptz;
  v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_month is null or not isfinite(p_month) or p_month<>date_trunc('month',p_month)::date
    or p_month<date '2000-01-01' or p_month>date '2199-12-01' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if p_location_id is not null and not exists(
    select 1 from public.scheduling_locations where id=p_location_id and active) then
    return jsonb_build_object('ok',false,'code','location_unavailable');
  end if;
  -- The reference type is the shortest active type; the earliest created wins a tie.
  select * into v_type from public.appointment_types
    where active and (p_appointment_type_id is null or id=p_appointment_type_id)
    order by duration_minutes, created_at, id limit 1;
  if not found then return jsonb_build_object('ok',false,'code','type_unavailable'); end if;

  v_last:=(p_month+interval '1 month'-interval '1 day')::date;
  v_month_start:=p_month::timestamp at time zone 'America/New_York';
  v_month_end:=(v_last+1)::timestamp at time zone 'America/New_York';

  with providers as (
    select id,name,sort_order from public.scheduling_providers where active and bookable
  ), locations as (
    select id,name from public.scheduling_locations where active and (p_location_id is null or id=p_location_id)
  ), days as (
    select d::date as day from generate_series(p_month::timestamp,v_last::timestamp,interval '1 day') d
  ), provider_working as (
    select w.provider_id,w.day,range_agg(r) as working,
      jsonb_agg(distinct l.name) as location_names
    from public.portal_schedule_working(p_month,v_last,null,p_location_id) w
    cross join lateral unnest(w.working) as r
    join locations l on l.id=w.location_id
    group by w.provider_id,w.day
  ), provider_minutes as (
    select pw.provider_id,pw.day,pw.location_names,
      (select sum(extract(epoch from upper(r)-lower(r)))/60 from unnest(pw.working) r) as minutes
    from provider_working pw
  ), slots as (
    select o.provider_id,o.day,o.starts_at
    from public.portal_schedule_greedy_opens(p_month,v_last,null,p_location_id,p_appointment_type_id) o
  ), provider_rows as (
    select pm.day,
      sum(pm.minutes) as working_minutes,
      sum((select count(*) from slots s where s.provider_id=pm.provider_id and s.day=pm.day)) as open,
      jsonb_agg(jsonb_build_object(
        'id',p.id,'name',p.name,
        'locations',(select jsonb_agg(n order by n) from jsonb_array_elements_text(pm.location_names) n),
        'open',(select count(*) from slots s where s.provider_id=pm.provider_id and s.day=pm.day),
        'firstOpen',coalesce((select jsonb_agg(x.starts_at order by x.starts_at) from (
          select s.starts_at from slots s where s.provider_id=pm.provider_id and s.day=pm.day
          order by s.starts_at limit 2) x),'[]'::jsonb))
        order by p.sort_order,lower(p.name),p.id) as providers
    from provider_minutes pm join providers p on p.id=pm.provider_id
    where pm.minutes>0
    group by pm.day
  ), visits as (
    select (a.starts_at at time zone 'America/New_York')::date as day,
      count(*) filter (where a.status in ('scheduled','checked_in','completed','no_show')
        and p.id is not null and l.id is not null) as booked,
      coalesce(sum(extract(epoch from a.reserved_until-a.reserved_from)/60) filter (
        where a.status in ('scheduled','checked_in','completed','no_show')
        and p.id is not null and l.id is not null),0) as reserved_minutes,
      count(*) filter (where a.status in ('checked_in','completed')) as seen
    from public.appointments a
    left join providers p on p.id=a.provider_id
    left join locations l on l.id=a.location_id
    where a.starts_at>=v_month_start and a.starts_at<v_month_end
      -- A visit that starts in the month overlaps it, so this repeats the bounds in a form the
      -- interval index serves.
      and tstzrange(a.starts_at,a.ends_at,'[)')&&tstzrange(v_month_start,v_month_end,'[)')
      and (p_location_id is null or a.location_id=p_location_id)
    group by 1
  )
  select jsonb_build_object('ok',true,'observedAt',v_now,'today',v_today,
    'month',to_char(p_month,'YYYY-MM'),'timeZone','America/New_York',
    'referenceType',jsonb_build_object('id',v_type.id,'name',v_type.name,
      'durationMinutes',v_type.duration_minutes,'bufferBeforeMinutes',v_type.buffer_before_minutes,
      'bufferAfterMinutes',v_type.buffer_after_minutes,'version',v_type.version),
    'days',jsonb_agg(case
      when coalesce(pr.working_minutes,0)=0 then jsonb_build_object('date',dy.day,'status','closed',
        'open',null,'bookedShare',null,'seen',null)
      when dy.day<v_today then jsonb_build_object('date',dy.day,'status','past',
        'open',null,'bookedShare',null,'seen',coalesce(v.seen,0))
      else jsonb_build_object('date',dy.day,
        'status',case when pr.open=0 then 'full' else 'open' end,
        'open',pr.open,
        'bookedShare',case when pr.open=0 then 1 else
          round(coalesce(v.booked,0)::numeric/(coalesce(v.booked,0)+pr.open),4) end,
        'seen',null,
        'booked',coalesce(v.booked,0),
        'capacity',coalesce(v.booked,0)+pr.open,
        'providers',pr.providers)
    end order by dy.day))
  into v_result
  from days dy
  left join provider_rows pr on pr.day=dy.day
  left join visits v on v.day=dy.day;
  return v_result;
end;
$function$;
revoke execute on function public.portal_schedule_month_summary(p_actor_id uuid, p_month date, p_location_id uuid, p_appointment_type_id uuid) from public, anon, authenticated;
grant execute on function public.portal_schedule_month_summary(p_actor_id uuid, p_month date, p_location_id uuid, p_appointment_type_id uuid) to service_role;

create or replace function public.portal_schedule_month_availability(
  p_actor_id uuid, p_month date, p_appointment_type_id uuid, p_request_location text,
  p_patient_id uuid default null
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  v_now timestamptz:=statement_timestamp();
  v_today date:=(statement_timestamp() at time zone 'America/New_York')::date;
  v_type public.appointment_types%rowtype;
  v_last date;
  v_month_start timestamptz;
  v_month_end timestamptz;
  v_locations uuid[];
  v_row record;
  v_start timestamptz;
  v_until timestamptz;
  v_step integer:=public.portal_booking_interval();
  v_interval interval:=make_interval(mins=>v_step);
  v_open jsonb[];
  v_entries jsonb[]:='{}';
  v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_month is null or not isfinite(p_month) or p_month<>date_trunc('month',p_month)::date
    or p_month<date '2000-01-01' or p_month>date '2199-12-01' or p_appointment_type_id is null
    or p_request_location is null or p_request_location not in ('tampa','lutz','any') then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if p_patient_id is not null then
    if not exists(select 1 from public.patients where id=p_patient_id) then
      return jsonb_build_object('ok',false,'code','patient_not_found');
    end if;
    if exists(select 1 from public.patients where id=p_patient_id and archived_at is not null) then
      return jsonb_build_object('ok',false,'code','patient_archived');
    end if;
  end if;
  select * into v_type from public.appointment_types where id=p_appointment_type_id and active;
  if not found then return jsonb_build_object('ok',false,'code','type_unavailable'); end if;
  select array_agg(id order by name,id) into v_locations from public.scheduling_locations
    where active and request_location is not null
    and (p_request_location='any' or request_location=p_request_location);
  if v_locations is null then return jsonb_build_object('ok',false,'code','location_unavailable'); end if;

  v_last:=(p_month+interval '1 month'-interval '1 day')::date;
  v_month_start:=p_month::timestamp at time zone 'America/New_York';
  v_month_end:=(v_last+1)::timestamp at time zone 'America/New_York';

  for v_row in
    with chosen as materialized (
      -- Providers scheduled at the office this month: an hours row or an available exception.
      select p.id,p.name,row_number() over(order by p.sort_order,lower(p.name),p.id) as ord
      from public.scheduling_providers p
      where p.active and p.bookable and exists(select 1 from public.appointment_type_providers x
        where x.appointment_type_id=v_type.id and x.provider_id=p.id) and (
        exists(select 1 from public.provider_hours h where h.provider_id=p.id and h.location_id=any(v_locations)
          and h.valid_from<=v_last and (h.valid_to is null or h.valid_to>=p_month))
        or exists(select 1 from public.provider_time_exceptions e where e.provider_id=p.id and e.kind='available'
          and e.location_id=any(v_locations) and e.starts_at<v_month_end and e.ends_at>v_month_start))
    ), offices as materialized (
      select l.id,l.name,row_number() over(order by l.name,l.id) as ord
      from public.scheduling_locations l where l.id=any(v_locations)
    ), days as materialized (
      -- Today or the 1st, whichever is later, through the last day.
      select d::date as day,d at time zone 'America/New_York' as day_start,
        (d+interval '1 day') at time zone 'America/New_York' as day_end
      from generate_series(greatest(p_month,v_today)::timestamp,v_last::timestamp,interval '1 day') d
    ), exceptions as materialized (
      -- A type reserves at most 12 hours before its start and 36 after, by its table checks.
      select e.provider_id,e.location_id,e.kind,e.starts_at,e.ends_at
      from public.provider_time_exceptions e join chosen p on p.id=e.provider_id
      where e.starts_at<v_month_end+interval '2 days' and e.ends_at>v_month_start-interval '1 day'
    ), windows as materialized (
      select h.provider_id,h.location_id,dy.day,
        (dy.day::timestamp+make_interval(mins=>h.open_minute)) at time zone 'America/New_York' as opens_at,
        (dy.day::timestamp+make_interval(mins=>h.close_minute)) at time zone 'America/New_York' as closes_at
      from days dy join public.provider_hours h on h.weekday=extract(dow from dy.day)::integer
        and dy.day>=h.valid_from and (h.valid_to is null or dy.day<=h.valid_to)
      join chosen p on p.id=h.provider_id where h.location_id=any(v_locations)
    ), scheduled as materialized (
      -- Scheduled time joins hours and available exceptions; a closed office day has none.
      select x.provider_id,x.location_id,x.day,range_agg(x.open_range) as open_ranges
      from (
        select w.provider_id,w.location_id,w.day,tstzrange(w.opens_at,w.closes_at,'[)') as open_range
        from windows w
        union all
        select e.provider_id,e.location_id,dy.day,
          tstzrange(greatest(e.starts_at,dy.day_start),least(e.ends_at,dy.day_end),'[)')
        from exceptions e join days dy on e.starts_at<dy.day_end and e.ends_at>dy.day_start
        where e.kind='available' and e.location_id=any(v_locations)
      ) x
      group by 1,2,3 having not isempty(range_agg(x.open_range))
        and not exists(select 1 from public.location_closures c where c.location_id=x.location_id and c.closed_on=x.day)
    ), away as materialized (
      -- An unavailable exception with no office covers every office.
      select p.id as provider_id,o.id as location_id,range_agg(tstzrange(e.starts_at,e.ends_at,'[)')) as ranges
      from chosen p cross join offices o join exceptions e on e.provider_id=p.id and e.kind='unavailable'
        and (e.location_id is null or e.location_id=o.id)
      group by 1,2
    ), booked as materialized (
      select p.id as provider_id,a.location_id,a.starts_at,a.reserved_from,a.reserved_until
      from chosen p join public.appointments a on a.provider_id=p.id and a.status<>'cancelled'
        and tstzrange(a.reserved_from,a.reserved_until,'[)')
          &&tstzrange(v_month_start-interval '1 day',v_month_end+interval '2 days','[)')
    ), held as materialized (
      -- A booked appointment holds its provider at every office, for its own time only.
      select provider_id,range_agg(tstzrange(reserved_from,reserved_until,'[)')) as ranges from booked group by 1
    ), counts as materialized (
      select provider_id,location_id,(starts_at at time zone 'America/New_York')::date as day,count(*)::integer as booked
      from booked where starts_at>=v_month_start and starts_at<v_month_end group by 1,2,3
    ), patient_held as materialized (
      -- The patient's own visits, without buffers. Always one row; null when no patient is asked about.
      select range_agg(tstzrange(a.starts_at,a.ends_at,'[)')) as ranges from public.appointments a
      where a.patient_id=p_patient_id and a.status<>'cancelled'
    ), grid as (
      select dy.day,s.instant,s.instant at time zone 'America/New_York' as wall_time,
        count(*) over(partition by dy.day,s.instant at time zone 'America/New_York') as occurrences
      from days dy cross join lateral generate_series(dy.day_start,dy.day_end-interval '1 minute',interval '15 minutes') as s(instant)
    ), marks as materialized (
      -- A start is in the future, on the practice clock's marks, and not a time the autumn clock
      -- change repeats.
      select r.day,r.instant,r.reserved_from,r.reserved_until,
        tstzrange(r.reserved_from,r.reserved_until,'[)') as reserved,
        tstzrange(r.instant,r.instant+make_interval(mins=>v_type.duration_minutes),'[)') as visit
      from (
        select g.day,g.instant,g.instant-make_interval(mins=>v_type.buffer_before_minutes) as reserved_from,
          g.instant+make_interval(mins=>v_type.duration_minutes+v_type.buffer_after_minutes) as reserved_until
        from grid g where g.occurrences=1 and g.instant>v_now
          and (extract(hour from g.wall_time)::integer*60+extract(minute from g.wall_time)::integer)%v_step=0
      ) r
    ), allowed as (
      -- The reserved time fits whole in one hours row or in one available exception, as
      -- portal_schedule_allows reads it. That function takes the hours of the day the reserved time
      -- starts. Hours end by midnight, so that is the visit's own day in every row that can fit.
      select w.provider_id,w.location_id,m.day,m.instant,m.reserved,m.visit
      from marks m join windows w on w.day=m.day and w.opens_at<=m.reserved_from and w.closes_at>=m.reserved_until
      union
      select e.provider_id,e.location_id,m.day,m.instant,m.reserved,m.visit
      from marks m join exceptions e on e.kind='available' and e.location_id=any(v_locations)
        and e.starts_at<=m.reserved_from and e.ends_at>=m.reserved_until
    ), free as materialized (
      select f.provider_id,f.location_id,f.day,array_agg(f.instant order by f.instant) as starts
      from allowed f
      left join away w on w.provider_id=f.provider_id and w.location_id=f.location_id
      left join held b on b.provider_id=f.provider_id
      cross join patient_held v
      where not coalesce(w.ranges&&f.reserved,false) and not coalesce(b.ranges&&f.reserved,false)
        and not coalesce(v.ranges&&f.visit,false)
      group by 1,2,3
    )
    select p.id as provider_id,p.name as provider_name,dy.day,o.id as location_id,o.name as location_name,
      coalesce(n.booked,0) as booked,f.starts,
      isempty(s.open_ranges-coalesce(w.ranges,'{}'::tstzmultirange)) as time_off
    from chosen p cross join days dy
    left join (scheduled s join offices o on o.id=s.location_id) on s.provider_id=p.id and s.day=dy.day
    left join away w on w.provider_id=p.id and w.location_id=o.id
    left join counts n on n.provider_id=p.id and n.location_id=o.id and n.day=dy.day
    left join free f on f.provider_id=p.id and f.location_id=o.id and f.day=dy.day
    order by p.ord,dy.day,o.ord
  loop
    if v_row.location_id is null then
      v_entries:=v_entries||jsonb_build_object(
        'date',v_row.day,'providerId',v_row.provider_id,'providerName',v_row.provider_name,
        'locationId',null,'locationName',null,'open','[]'::jsonb,'booked',0,'capacity',0,
        'reason','no_hours');
      continue;
    end if;
    v_open:='{}';
    -- The next opening is the next mark, or the first mark after the type's time when longer.
    v_until:='-infinity'::timestamptz;
    foreach v_start in array coalesce(v_row.starts,'{}') loop
      if v_start-make_interval(mins=>v_type.buffer_before_minutes)>=v_until then
        v_open:=v_open||jsonb_build_object('startsAt',v_start,
          'time',to_char(v_start at time zone 'America/New_York','HH24:MI'));
        v_until:=greatest(v_start+make_interval(mins=>v_type.duration_minutes+v_type.buffer_after_minutes),
          v_start+v_interval);
      end if;
    end loop;
    v_entries:=v_entries||jsonb_build_object(
      'date',v_row.day,'providerId',v_row.provider_id,'providerName',v_row.provider_name,
      'locationId',v_row.location_id,'locationName',v_row.location_name,
      'open',to_jsonb(v_open),'booked',v_row.booked,'capacity',v_row.booked+cardinality(v_open),
      'reason',case when cardinality(v_open)>0 then null
        when v_row.time_off then 'time_off' else 'booked_out' end);
  end loop;

  select jsonb_build_object('ok',true,'observedAt',v_now,'today',v_today,
    'month',to_char(p_month,'YYYY-MM'),'timeZone','America/New_York',
    'appointmentType',jsonb_build_object('id',v_type.id,'name',v_type.name,'version',v_type.version,
      'durationMinutes',v_type.duration_minutes,'bufferBeforeMinutes',v_type.buffer_before_minutes,
      'bufferAfterMinutes',v_type.buffer_after_minutes),
    'locations',(select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'requestLocation',l.request_location)
      order by l.name,l.id) from public.scheduling_locations l where l.id=any(v_locations)),
    'providers',coalesce((select jsonb_agg(jsonb_build_object('id',x.provider_id,'name',x.provider_name,
        'locations',x.locations) order by x.position)
      from (select e.value->>'providerId' provider_id,e.value->>'providerName' provider_name,
          min(e.ordinality) position,
          jsonb_agg(distinct jsonb_build_object('id',e.value->'locationId','name',e.value->'locationName'))
            filter (where e.value->>'locationId' is not null) locations
        from unnest(v_entries) with ordinality e(value,ordinality) group by 1,2) x
      where x.locations is not null),'[]'::jsonb),
    'days',(select jsonb_agg(jsonb_build_object('date',d.day,'past',d.day<v_today,
        'open',coalesce(t.open,0),'booked',coalesce(t.booked,0),'capacity',coalesce(t.capacity,0),
        'providers',coalesce(t.providers,'[]'::jsonb)) order by d.day)
      from (select g::date as day from generate_series(p_month::timestamp,v_last::timestamp,interval '1 day') g) d
      left join lateral (
        select sum(jsonb_array_length(e.value->'open')) open,sum((e.value->>'booked')::int) booked,
          sum((e.value->>'capacity')::int) capacity,
          jsonb_agg(e.value-'date' order by e.ordinality) providers
        from unnest(v_entries) with ordinality e(value,ordinality)
        where (e.value->>'date')::date=d.day
      ) t on true))
  into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_schedule_month_availability(p_actor_id uuid, p_month date, p_appointment_type_id uuid, p_request_location text, p_patient_id uuid) from public, anon, authenticated;
grant execute on function public.portal_schedule_month_availability(p_actor_id uuid, p_month date, p_appointment_type_id uuid, p_request_location text, p_patient_id uuid) to service_role;

-- The week: open cells carry the type they were measured in, visits carry the type's icon.
create or replace function public.portal_schedule_week(
  p_actor_id uuid, p_week_start date, p_provider_ids uuid[], p_location_id uuid default null,
  p_appointment_type_id uuid default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_now timestamptz := statement_timestamp();
  v_today date := (statement_timestamp() at time zone 'America/New_York')::date;
  v_type public.appointment_types%rowtype;
  v_last date;
  v_week_start timestamptz;
  v_week_end timestamptz;
  v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_week_start is null or not isfinite(p_week_start) or extract(dow from p_week_start)<>0
    or p_week_start<date '2000-01-01' or p_week_start>date '2199-12-31'
    or p_provider_ids is null or cardinality(p_provider_ids) not between 1 and 3
    or array_position(p_provider_ids,null) is not null
    or (select count(distinct x) from unnest(p_provider_ids) x)<>cardinality(p_provider_ids) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if (select count(*) from public.scheduling_providers where active and id=any(p_provider_ids))
    <>cardinality(p_provider_ids) then
    return jsonb_build_object('ok',false,'code','provider_unavailable');
  end if;
  if p_location_id is not null and not exists(
    select 1 from public.scheduling_locations where id=p_location_id and active) then
    return jsonb_build_object('ok',false,'code','location_unavailable');
  end if;
  -- The month summary's reference type: the shortest active type, the earliest created on a tie.
  select * into v_type from public.appointment_types
    where active and (p_appointment_type_id is null or id=p_appointment_type_id)
    order by duration_minutes, created_at, id limit 1;
  if not found then return jsonb_build_object('ok',false,'code','type_unavailable'); end if;

  v_last:=p_week_start+6;
  v_week_start:=p_week_start::timestamp at time zone 'America/New_York';
  v_week_end:=(v_last+1)::timestamp at time zone 'America/New_York';

  with chosen as (
    select u.id,u.ord from unnest(p_provider_ids) with ordinality as u(id,ord)
  ), providers as (
    select c.id,c.ord,p.name from chosen c join public.scheduling_providers p on p.id=c.id
  ), locations as (
    select id,name from public.scheduling_locations where active and (p_location_id is null or id=p_location_id)
  ), days as (
    select d::date as day from generate_series(p_week_start::timestamp,v_last::timestamp,interval '1 day') d
  ), working as (
    select w.provider_id,w.day,range_agg(r) as working
    from public.portal_schedule_working(p_week_start,v_last,p_provider_ids,p_location_id) w
    cross join lateral unnest(w.working) as r
    group by w.provider_id,w.day
  ), slots as (
    select o.provider_id,o.day,o.starts_at,o.ends_at,o.location_id,o.appointment_type_id
    from public.portal_schedule_greedy_opens(p_week_start,v_last,p_provider_ids,p_location_id,p_appointment_type_id) o
  ), visits as (
    select a.id,a.provider_id,(a.starts_at at time zone 'America/New_York')::date as day,
      a.starts_at,a.ends_at,a.status,t.name as type_name,t.icon as type_icon,pt.name as patient_name
    from public.appointments a
    join public.appointment_types t on t.id=a.appointment_type_id
    join public.patients pt on pt.id=a.patient_id
    where a.provider_id=any(p_provider_ids) and a.status<>'cancelled'
      and a.starts_at>=v_week_start and a.starts_at<v_week_end
      and (p_location_id is null or a.location_id=p_location_id)
  )
  select jsonb_build_object('ok',true,'observedAt',v_now,'today',v_today,
    'weekStart',p_week_start,'timeZone','America/New_York',
    'activeProviderCount',(select count(*) from public.scheduling_providers where active and bookable),
    'referenceType',jsonb_build_object('id',v_type.id,'name',v_type.name,
      'durationMinutes',v_type.duration_minutes,'version',v_type.version),
    'providers',(select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'days',(
      select jsonb_agg(jsonb_build_object(
        'date',dy.day,
        'working',coalesce((select jsonb_agg(jsonb_build_object('from',lower(r),'until',upper(r)) order by lower(r))
          from working w cross join lateral unnest(w.working) as r
          where w.provider_id=p.id and w.day=dy.day),'[]'::jsonb),
        'appointments',coalesce((select jsonb_agg(jsonb_build_object(
            'id',v.id,'startsAt',v.starts_at,'endsAt',v.ends_at,'status',v.status,
            'appointmentType',v.type_name,'appointmentTypeIcon',v.type_icon,'patientName',v.patient_name,
            -- The list name is the surname: the last word of the registry name.
            'patientListName',(regexp_match(v.patient_name,'(\S+)$'))[1])
          order by v.starts_at,v.id)
          from visits v where v.provider_id=p.id and v.day=dy.day),'[]'::jsonb),
        'open',coalesce((select jsonb_agg(jsonb_build_object('startsAt',s.starts_at,'endsAt',s.ends_at,
            'locationId',s.location_id,'locationName',l.name,
            'type',jsonb_build_object('id',t.id,'name',t.name,'version',t.version,
              'durationMinutes',t.duration_minutes)) order by s.starts_at)
          from slots s join locations l on l.id=s.location_id
          join public.appointment_types t on t.id=s.appointment_type_id
          where s.provider_id=p.id and s.day=dy.day),'[]'::jsonb),
        'seen',case when dy.day<v_today then (select count(*) from visits v
          where v.provider_id=p.id and v.day=dy.day and v.status in ('checked_in','completed')) end,
        'openCount',case when dy.day>=v_today then (select count(*) from slots s
          where s.provider_id=p.id and s.day=dy.day) end)
        order by dy.day) from days dy))
      order by p.ord) from providers p))
  into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_schedule_week(p_actor_id uuid, p_week_start date, p_provider_ids uuid[], p_location_id uuid, p_appointment_type_id uuid) from public, anon, authenticated;
grant execute on function public.portal_schedule_week(p_actor_id uuid, p_week_start date, p_provider_ids uuid[], p_location_id uuid, p_appointment_type_id uuid) to service_role;

-- The week view opens on a bookable provider: the remembered one, else the first in schedule order.
create or replace function public.portal_schedule_week_provider(p_actor_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_remembered uuid;
  v_provider uuid;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  select s.week_provider_id into v_remembered from public.staff_schedule_preferences s
    join public.scheduling_providers p on p.id=s.week_provider_id and p.active and p.bookable
    where s.staff_user_id=p_actor_id;
  v_provider:=coalesce(v_remembered,(select id from public.scheduling_providers
    where active and bookable order by sort_order,lower(name),id limit 1));
  return jsonb_build_object('ok',true,'providerId',v_provider,'remembered',v_remembered is not null);
end;
$$;
revoke execute on function public.portal_schedule_week_provider(p_actor_id uuid) from public, anon, authenticated;
grant execute on function public.portal_schedule_week_provider(p_actor_id uuid) to service_role;

create or replace function public.portal_remember_week_provider(p_actor_id uuid, p_provider_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_provider_id is null then return jsonb_build_object('ok',false,'code','invalid_command'); end if;
  if not exists(select 1 from public.scheduling_providers where id=p_provider_id and active and bookable) then
    return jsonb_build_object('ok',false,'code','provider_unavailable');
  end if;
  insert into public.staff_schedule_preferences as s (staff_user_id,week_provider_id,updated_at)
    values (p_actor_id,p_provider_id,statement_timestamp())
    on conflict (staff_user_id) do update
      set week_provider_id=excluded.week_provider_id,updated_at=excluded.updated_at;
  return jsonb_build_object('ok',true,'providerId',p_provider_id);
end;
$$;
revoke execute on function public.portal_remember_week_provider(p_actor_id uuid, p_provider_id uuid) from public, anon, authenticated;
grant execute on function public.portal_remember_week_provider(p_actor_id uuid, p_provider_id uuid) to service_role;

-- The day: bookable providers in schedule order. A provider off booking who still has visits
-- that day keeps a column, so no visit is hidden; the off list names bookable providers only.
create or replace function public.portal_schedule_day(
  p_actor_id uuid, p_date date, p_appointment_type_id uuid default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_now timestamptz := statement_timestamp();
  v_today date := (statement_timestamp() at time zone 'America/New_York')::date;
  v_type public.appointment_types%rowtype;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_date is null or not isfinite(p_date)
    or p_date<date '2000-01-01' or p_date>date '2199-12-31' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  -- The month summary's reference type: the shortest active type, the earliest created on a tie.
  select * into v_type from public.appointment_types
    where active and (p_appointment_type_id is null or id=p_appointment_type_id)
    order by duration_minutes, created_at, id limit 1;
  if not found then return jsonb_build_object('ok',false,'code','type_unavailable'); end if;

  v_day_start:=p_date::timestamp at time zone 'America/New_York';
  v_day_end:=(p_date+1)::timestamp at time zone 'America/New_York';

  with providers as (
    select id,name,bookable,sort_order from public.scheduling_providers where active
  ), locations as (
    select id,name from public.scheduling_locations where active
  ), working as (
    select w.provider_id,w.location_id,lower(r) as from_at,upper(r) as until_at
    from public.portal_schedule_working(p_date,p_date,null,null) w
    cross join lateral unnest(w.working) as r
  ), slots as (
    select o.provider_id,o.location_id,o.starts_at,o.ends_at,o.appointment_type_id
    from public.portal_schedule_greedy_opens(p_date,p_date,null,null,p_appointment_type_id) o
  ), visits as (
    select a.id,a.version,a.provider_id,a.starts_at,a.ends_at,a.status,
      t.name as type_name,t.icon as type_icon,pt.name as patient_name
    from public.appointments a
    join public.appointment_types t on t.id=a.appointment_type_id
    join public.patients pt on pt.id=a.patient_id
    where a.status<>'cancelled' and a.starts_at>=v_day_start and a.starts_at<v_day_end
  ), shown as (
    select p.id,p.name,p.bookable,p.sort_order from providers p
    where exists(select 1 from working w where w.provider_id=p.id)
      or exists(select 1 from visits v where v.provider_id=p.id)
  )
  select jsonb_build_object('ok',true,'observedAt',v_now,'today',v_today,
    'date',p_date,'timeZone','America/New_York',
    'activeProviderCount',(select count(*) from providers where bookable),
    'referenceType',jsonb_build_object('id',v_type.id,'name',v_type.name,
      'durationMinutes',v_type.duration_minutes,'version',v_type.version),
    'providers',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'bookable',s.bookable,
      'working',coalesce((select jsonb_agg(jsonb_build_object('from',w.from_at,'until',w.until_at,
          'locationId',w.location_id,'locationName',l.name) order by w.from_at,l.name)
        from working w join locations l on l.id=w.location_id where w.provider_id=s.id),'[]'::jsonb),
      'appointments',coalesce((select jsonb_agg(jsonb_build_object(
          'id',v.id,'version',v.version,'startsAt',v.starts_at,'endsAt',v.ends_at,'status',v.status,
          'appointmentType',v.type_name,'appointmentTypeIcon',v.type_icon,'patientName',v.patient_name,
          -- The list name is the surname: the last word of the registry name.
          'patientListName',(regexp_match(v.patient_name,'(\S+)$'))[1])
        order by v.starts_at,v.id)
        from visits v where v.provider_id=s.id),'[]'::jsonb),
      'open',coalesce((select jsonb_agg(jsonb_build_object('startsAt',o.starts_at,'endsAt',o.ends_at,
          'locationId',o.location_id,'locationName',l.name,
          'type',jsonb_build_object('id',t.id,'name',t.name,'version',t.version,
            'durationMinutes',t.duration_minutes)) order by o.starts_at)
        from slots o join locations l on l.id=o.location_id
        join public.appointment_types t on t.id=o.appointment_type_id where o.provider_id=s.id),'[]'::jsonb),
      'seen',case when p_date<v_today then (select count(*) from visits v
        where v.provider_id=s.id and v.status in ('checked_in','completed')) end,
      'openCount',case when p_date>=v_today then (select count(*) from slots o
        where o.provider_id=s.id) end)
      order by s.sort_order,lower(s.name),s.id) from shown s),'[]'::jsonb),
    'off',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name)
      order by p.sort_order,lower(p.name),p.id)
      from providers p where p.bookable and not exists(select 1 from shown s where s.id=p.id)),'[]'::jsonb))
  into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_schedule_day(p_actor_id uuid, p_date date, p_appointment_type_id uuid) from public, anon, authenticated;
grant execute on function public.portal_schedule_day(p_actor_id uuid, p_date date, p_appointment_type_id uuid) to service_role;

notify pgrst, 'reload schema';
