-- The Schedule's month, week and day reads look only at the days asked for. The opening search
-- compared every candidate mark with every booking the provider ever had, and the month summary
-- read every appointment ever made, so each read slowed as the practice's history grew. Each
-- added condition is implied by one already there: the answers do not change.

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
revoke execute on function public.portal_schedule_greedy_opens(date,date,uuid[],uuid,uuid) from public,anon,authenticated;
grant execute on function public.portal_schedule_greedy_opens(date,date,uuid[],uuid,uuid) to service_role;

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
revoke execute on function public.portal_schedule_month_summary(uuid,date,uuid,uuid) from public,anon,authenticated;
grant execute on function public.portal_schedule_month_summary(uuid,date,uuid,uuid) to service_role;
