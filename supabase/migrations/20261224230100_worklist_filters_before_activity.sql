-- The worklist read built every request ever made, with two audit_log lookups each, and only then
-- applied the status filter. It now filters first, looks up audit history only for the rows it
-- returns, and takes the four status counts from one pass over requests. Results are unchanged.
-- It also accepts pages of up to 5,000 rows, so Home reads its open set in one call; the staff
-- API keeps its own 200-row cap. CREATE OR REPLACE keeps the existing owner and grants.
--
-- portal_request_worklist_rows has no caller after this. It stays for now, because dropping it here
-- fails any worklist read already running; a later migration can remove it.
create or replace function public.portal_read_request_worklist(p_actor_id uuid,p_filter jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  v_query text; v_location text; v_from timestamptz; v_to timestamptz; v_now timestamptz;
  v_statuses text[]; v_buckets text[]; v_offset bigint; v_limit integer; v_neighbor uuid;
  v_today date; v_previous_morning timestamptz; v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles
    where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_filter is null or jsonb_typeof(p_filter)<>'object'
    or p_filter-array['query','location','receivedFrom','receivedTo','now','statuses','buckets','offset','limit','neighborId']<>'{}'::jsonb
    or (p_filter ? 'query' and jsonb_typeof(p_filter->'query')<>'string')
    or (p_filter ? 'location' and jsonb_typeof(p_filter->'location') not in ('string','null'))
    or (p_filter ? 'statuses' and jsonb_typeof(p_filter->'statuses') not in ('array','null'))
    or (p_filter ? 'buckets' and jsonb_typeof(p_filter->'buckets') not in ('array','null'))
    or (p_filter ? 'offset' and jsonb_typeof(p_filter->'offset')<>'number')
    or (p_filter ? 'limit' and jsonb_typeof(p_filter->'limit')<>'number')
    or (p_filter ? 'neighborId' and jsonb_typeof(p_filter->'neighborId') not in ('string','null')) then
    return jsonb_build_object('ok',false,'code','invalid_query');
  end if;
  if exists(select 1 from jsonb_each(p_filter) pair
    where pair.key in ('receivedFrom','receivedTo','now') and pair.value<>'null'::jsonb
      and (jsonb_typeof(pair.value)<>'string' or pair.value#>>'{}' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$')) then
    return jsonb_build_object('ok',false,'code','invalid_query');
  end if;
  v_query:=coalesce(p_filter->>'query',''); v_location:=p_filter->>'location';
  v_from:=(p_filter->>'receivedFrom')::timestamptz; v_to:=(p_filter->>'receivedTo')::timestamptz;
  v_now:=coalesce((p_filter->>'now')::timestamptz,statement_timestamp());
  v_offset:=coalesce((p_filter->>'offset')::bigint,0); v_limit:=coalesce((p_filter->>'limit')::int,50);
  v_neighbor:=(p_filter->>'neighborId')::uuid;
  if p_filter->'statuses' is not null and p_filter->'statuses'<>'null'::jsonb then
    select array_agg(value) into v_statuses from jsonb_array_elements_text(p_filter->'statuses');
    if coalesce(cardinality(v_statuses),0) not between 1 and 4
      or not (v_statuses<@array['new','contacted','scheduled','closed']) then
      return jsonb_build_object('ok',false,'code','invalid_query');
    end if;
  end if;
  if p_filter->'buckets' is not null and p_filter->'buckets'<>'null'::jsonb then
    select array_agg(value) into v_buckets from jsonb_array_elements_text(p_filter->'buckets');
    if coalesce(cardinality(v_buckets),0) not between 1 and 6
      or not (v_buckets<@array['new','follow_up','stale','upcoming','scheduled','closed']) then
      return jsonb_build_object('ok',false,'code','invalid_query');
    end if;
  end if;
  if char_length(v_query)>100 or v_query<>btrim(v_query)
    or (v_location is not null and v_location not in ('any','tampa','lutz'))
    or not isfinite(v_now) or (v_from is not null and not isfinite(v_from))
    or (v_to is not null and not isfinite(v_to)) or (v_from is not null and v_to<=v_from)
    or v_offset not between 0 and 9007199254740991 or v_limit not between 1 and 5000
    or (p_filter ? 'offset' and (p_filter->>'offset')::numeric<>v_offset)
    or (p_filter ? 'limit' and (p_filter->>'limit')::numeric<>v_limit) then
    return jsonb_build_object('ok',false,'code','invalid_query');
  end if;
  v_query:=lower(v_query);
  -- Booked requests are shown as scheduled, so a scheduled filter also reads the stored name.
  v_statuses:=coalesce(v_statuses,array['new','contacted','scheduled','closed']);
  if 'scheduled'=any(v_statuses) then v_statuses:=v_statuses||array['booked']; end if;
  v_today:=(v_now at time zone 'America/New_York')::date;
  v_previous_morning:=((v_today-case extract(isodow from v_today)::int
    when 1 then 3 when 7 then 2 else 1 end)+time '08:00') at time zone 'America/New_York';
  with counted as materialized (
    -- The counts ignore the status and attention filters and need no audit history.
    select count(*) filter (where r.status='new') as new,
      count(*) filter (where r.status='contacted') as contacted,
      count(*) filter (where r.status in ('booked','scheduled')) as scheduled,
      count(*) filter (where r.status='closed') as closed
    from public.requests r
    where (v_query='' or strpos(lower(r.name),v_query)>0
      or strpos(lower(r.phone),v_query)>0 or strpos(lower(coalesce(r.email,'')),v_query)>0)
      and (v_location is null or r.location=v_location)
      and (v_from is null or r.created_at>=v_from)
      and (v_to is null or r.created_at<v_to)
  ), placed as (
    select r.id,r.created_at,r.follow_up_at,coalesce(activity.at,r.created_at) worked_at,
      case
        when r.status='new' then 0
        when r.status='contacted' and r.follow_up_at is not null
          and (r.follow_up_at at time zone 'America/New_York')::date<=v_today then 1
        when r.status='contacted' and r.follow_up_at is null
          and coalesce(activity.at,r.created_at)<v_previous_morning then 2
        when r.status='contacted' then 3
        when r.status in ('booked','scheduled') then 4
        else 5 end bucket_order
    from public.requests r
    left join lateral (
      -- Only a contacted request with no call-again day is placed by its latest activity.
      select a.at from public.audit_log a
      where r.status='contacted' and r.follow_up_at is null and a.entity='requests' and a.entity_id=r.id
      order by a.at desc,a.id desc limit 1
    ) activity on true
    where r.status=any(v_statuses)
      and (v_query='' or strpos(lower(r.name),v_query)>0
        or strpos(lower(r.phone),v_query)>0 or strpos(lower(coalesce(r.email,'')),v_query)>0)
      and (v_location is null or r.location=v_location)
      and (v_from is null or r.created_at>=v_from)
      and (v_to is null or r.created_at<v_to)
  ), scoped as materialized (
    select p.id,p.bucket_order,
      case p.bucket_order when 0 then p.created_at when 1 then p.follow_up_at
        when 2 then p.worked_at when 3 then p.follow_up_at end ascending_time,
      case when p.bucket_order>=3 then p.created_at end descending_time
    from placed p
    where v_buckets is null
      or (array['new','follow_up','stale','upcoming','scheduled','closed'])[p.bucket_order+1]=any(v_buckets)
  ), page as materialized (
    select * from scoped where v_neighbor is null
    order by bucket_order,ascending_time asc nulls last,descending_time desc nulls last,id
    offset v_offset limit v_limit
  ), items as (
    -- Only the returned rows read their details, patient link, and audit history.
    select p.*,jsonb_build_object('name',r.name,'phone',r.phone,'location',r.location,
      'preferred_time',r.preferred_time,'locale',r.locale,
      'status',case when r.status='booked' then 'scheduled' else r.status end,
      'id',r.id,'created_at',r.created_at,'follow_up_at',r.follow_up_at,
      'legacy_review_required',r.legacy_review_required,'version',r.version,
      'last_activity_at',activity.at,'last_activity_by',actor.actor_email,
      'bucket',(array['new','follow_up','stale','upcoming','scheduled','closed'])[p.bucket_order+1],
      'patient_id',link.patient_id) item
    from page p join public.requests r on r.id=p.id
    left join public.patient_request_links link on link.request_id=r.id
    left join lateral (
      select a.at from public.audit_log a where a.entity='requests' and a.entity_id=r.id
      order by a.at desc,a.id desc limit 1
    ) activity on true
    left join lateral (
      select a.actor_email from public.audit_log a
      where a.entity='requests' and a.entity_id=r.id and a.actor_email is not null and a.actor_email<>''
      order by a.at desc,a.id desc limit 1
    ) actor on true
  ), ordered as (
    select id,row_number() over w position,lag(id) over w prev_id,lead(id) over w next_id
    from scoped where v_neighbor is not null
    window w as (order by bucket_order,ascending_time asc nulls last,descending_time desc nulls last,id)
  )
  select jsonb_build_object('ok',true,'total',(select count(*) from scoped),
    'counts',(select to_jsonb(c) from counted c),
    'items',coalesce((select jsonb_agg(item order by bucket_order,ascending_time asc nulls last,
      descending_time desc nulls last,id) from items),'[]'::jsonb),
    'nextOffset',case when v_neighbor is null and v_offset+v_limit<(select count(*) from scoped)
      then v_offset+v_limit else null end,
    'neighbors',coalesce((select jsonb_build_object('prevId',prev_id,'nextId',next_id,'position',position)
      from ordered where id=v_neighbor),jsonb_build_object('prevId',null,'nextId',null,'position',null))) into v_result;
  return v_result;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format
  or numeric_value_out_of_range then return jsonb_build_object('ok',false,'code','invalid_query');
end;
$$;
