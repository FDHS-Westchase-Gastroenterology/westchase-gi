-- The booking calendar's month, read in one pass. The function asked
-- portal_available_appointment_slots about every provider, day and office, and each of those
-- asked portal_schedule_allows about every quarter hour, which read the provider's hours again.
-- One month ran thousands of nested statements. The rules and the answer are unchanged; each
-- step below names the rule it applies. The per-day read still serves the time picker, and
-- test/db/month-availability.test.ts holds the two to the same answer. Booking still checks the
-- time again under its own locks.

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
revoke execute on function public.portal_schedule_month_availability(uuid,date,uuid,text,uuid)
  from public,anon,authenticated;
grant execute on function public.portal_schedule_month_availability(uuid,date,uuid,text,uuid)
  to service_role;
