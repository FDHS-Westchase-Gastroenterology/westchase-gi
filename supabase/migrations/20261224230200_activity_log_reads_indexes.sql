-- The Activity log: the same rows, order and counts, read from indexes.
--
-- A page is 51 rows. To find them, and to count the rows the filters hide, the old read built every
-- row of the history in full, up to three times, and unpacked each one's JSON. Now the read finds
-- and counts rows from what the indexes hold, and builds in full only the rows it returns.
--
-- portal_activity_entries is the one place that says which rows the log has. A change to the
-- schedule's setup or to a patient shows whatever its command, so a command added there later cannot
-- go missing. A new command on an appointment and a new audit action stay hidden until the view
-- lists them, exactly as before; test/db/activity.test.ts fails until someone decides. The audit
-- index below repeats the view's list only to be usable: if the two ever differ, the log gets
-- slower, never shorter.

-- New indexes first and the old ones dropped last, so reads are held up only at the very end.
create index audit_log_activity_new_idx on public.audit_log (at desc, id desc) include (action)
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
create index scheduling_changes_occurred_new_idx on public.scheduling_changes (occurred_at desc, id desc)
  include (entity, command, compensates_change_id);
-- A search reads names through trigram indexes. Open requests and active patients have theirs.
create index requests_closed_name_key_idx on public.requests
  using gin (public.portal_name_key(name) extensions.gin_trgm_ops) where status = 'closed';

-- The row test sits outside the union on purpose: a branch with its own WHERE is planned alone, and
-- then a page would sort the whole branch instead of walking its index.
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

-- Planned for each call, so the filters that are off drop out of the plan.
create or replace function public.portal_read_activity(
  p_actor_id uuid,
  p_categories text[] default null,
  p_appointment_actions text[] default null,
  p_provider_id uuid default null,
  p_from date default null,
  p_to date default null,
  p_query text default null,
  p_before_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
) returns jsonb
language plpgsql stable security invoker set search_path = ''
set plan_cache_mode = 'force_custom_plan'
as $$
declare
  v_viewer public.staff_profiles%rowtype;
  v_admin boolean;
  v_from timestamptz;
  v_until timestamptz;
  v_tokens text[];
  v_hits jsonb;
  v_full integer;
  v_hit_categories text[];
  v_hit_appointment_actions text[];
  v_hit_actions text[];
  v_hit_actors text[];
  v_hit_people uuid[];
  v_hit_settings uuid[];
  v_rows jsonb;
  v_count integer;
  v_last jsonb;
  v_counts jsonb := null;
  v_total bigint;
  v_matching bigint;
begin
  select * into v_viewer from public.staff_profiles
    where user_id = p_actor_id and active and onboarded_at is not null;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'unauthorized');
  end if;
  v_admin := v_viewer.role = 'admin';

  if p_limit is null or p_limit not between 1 and 100
    or (p_before_at is null) <> (p_before_id is null)
    or (p_before_at is not null and not isfinite(p_before_at))
    or (p_categories is not null and (cardinality(p_categories) = 0 or not p_categories <@
      array['appointments', 'requests', 'schedule', 'sign_ins', 'settings']))
    or (p_appointment_actions is not null and (cardinality(p_appointment_actions) = 0
      or not p_appointment_actions <@ array['booked', 'moved', 'cancelled', 'checked_in', 'no_show', 'completed']))
    or (p_from is not null and p_to is not null and p_to < p_from)
    or (p_query is not null and char_length(p_query) > 200) then
    return jsonb_build_object('ok', false, 'code', 'invalid_command');
  end if;

  v_from := coalesce(p_from::timestamp at time zone 'America/New_York', '-infinity'::timestamptz);
  v_until := coalesce((p_to + 1)::timestamp at time zone 'America/New_York', 'infinity'::timestamptz);
  if p_query is not null then
    select array_agg(token order by ord) into v_tokens
    from regexp_split_to_table(btrim(public.portal_name_key(p_query)), ' ') with ordinality as t(token, ord)
    where token <> '';
    if cardinality(v_tokens) > 8 then
      return jsonb_build_object('ok', false, 'code', 'invalid_command');
    end if;
  end if;

  -- Resolve the search once: which keys each token matches as a word prefix.
  if v_tokens is not null then
    v_full := (1 << cardinality(v_tokens)) - 1;
    with t as (
      select token, (1 << (ord - 1)::integer) as bit
      from unnest(v_tokens) with ordinality as u(token, ord)
    ), keyed (k, words) as (
      select lower(s.email), concat_ws(' ', s.display_name, translate(s.email, '@._+', '    '))
        from public.staff_profiles s
      union all select s.id::text, s.display_name from public.staff_profiles s
      union all select v.id::text, v.name from public.scheduling_providers v
      union all select l.id::text, l.name from public.scheduling_locations l
      union all select y.id::text, y.name from public.appointment_types y
      union all select n.id::text, translate(n.email, '@._+', '    ')
        from public.notification_recipients n
      union all select 'c:' || w.key, w.words from (values
        ('appointments', 'appointment appointments'),
        ('requests', 'request requests patient patients'),
        ('schedule', 'schedule hours'),
        ('sign_ins', 'sign in signed in sign ins'),
        ('settings', 'settings')) as w(key, words)
      union all select 'a:' || w.key, w.words from (values
        ('booked', 'booked book'),
        ('moved', 'moved rescheduled reschedule'),
        ('cancelled', 'cancelled canceled cancel'),
        ('checked_in', 'checked in check in arrived'),
        ('no_show', 'no show'),
        ('completed', 'completed complete')) as w(key, words)
      union all select 'x:' || w.action, replace(replace(w.action, '.', ' '), '_', ' ')
        from unnest(array[
          'auth.sign_in', 'request.create', 'request.status_change', 'request.close',
          'request.call_outcome', 'request.note', 'request.authorized_delete',
          'request.retention_delete', 'request.retention_hold', 'request.workflow_command',
          'requests.export', 'requests.print_new', 'recipients.add', 'recipients.remove',
          'recipients.toggle', 'recipients.label_update', 'staff.invite', 'staff.onboard',
          'staff.deactivate', 'staff.role', 'staff.password_reset', 'staff.tour_restart',
          'staff.tour_dismiss', 'staff.tour_complete', 'maintainers.invite', 'maintainers.cancel',
          'maintainers.revoke',
          'save_provider', 'save_location', 'save_appointment_type', 'book', 'reschedule', 'cancel',
          'check_in', 'complete', 'no_show', 'undo', 'add_provider', 'set_provider_profile',
          'set_provider_weekly_hours', 'add_time_off', 'remove_time_off', 'set_provider_types',
          'reorder_appointment_types', 'set_appointment_type_active', 'delete_appointment_type',
          'save_location_details', 'add_location_closure', 'remove_location_closure', 'create',
          'update', 'set_archived', 'link_request', 'unlink_request']) as w(action)
    )
    select coalesce(jsonb_object_agg(m.k, m.mask), '{}'::jsonb) into v_hits
    from (
      select found.k, bit_or(found.bit) as mask
      from (
        select keyed.k, t.bit from keyed
          join t on public.portal_name_key(keyed.words) like '% ' || t.token || '%'
        -- Each pair covers every row; the halves match the name indexes' own conditions.
        union all select p.id::text, t.bit from t join public.patients p on p.archived_at is null
          and public.portal_name_key(p.name) like '% ' || t.token || '%'
        union all select p.id::text, t.bit from t join public.patients p on p.archived_at is not null
          and public.portal_name_key(p.name) like '% ' || t.token || '%'
        union all select q.id::text, t.bit from t join public.requests q on q.status <> 'closed'
          and public.portal_name_key(q.name) like '% ' || t.token || '%'
        union all select q.id::text, t.bit from t join public.requests q on q.status = 'closed'
          and public.portal_name_key(q.name) like '% ' || t.token || '%'
      ) found
      group by found.k
    ) m;

    -- A row has to match every word, so look for the word likely to match the fewest rows: one that
    -- is only in names, then the one with the fewest keys. A word with no key leaves every list
    -- empty, and nothing matches.
    with hit as (
      select h.key, h.value::integer as mask, h.key ~ '^[0-9a-f-]{36}$' as is_id
      from jsonb_each_text(v_hits) h
    ), rarest as (
      select 1 << (n - 1) as bit
      from generate_series(1, cardinality(v_tokens)) n
      left join hit on hit.mask & (1 << (n - 1)) <> 0
      group by n
      order by bool_or(not hit.is_id) is true, count(hit.key), n
      limit 1
    ), chosen as (
      select hit.key, hit.is_id from hit, rarest where hit.mask & rarest.bit <> 0
    ), ids as materialized (
      select key::uuid as id from chosen where is_id
    )
    select array_agg(substr(key, 3)) filter (where key like 'c:%'),
      array_agg(substr(key, 3)) filter (where key like 'a:%'),
      array_agg(substr(key, 3)) filter (where key like 'x:%'),
      array_agg(key) filter (where not is_id),
      (select array_agg(u.id) from (
        select id from ids
        union select l.request_id from public.patient_request_links l join ids on ids.id = l.patient_id) u),
      (select array_agg(ids.id) from ids where ids.id in (
        select v.id from public.scheduling_providers v
        union all select l.id from public.scheduling_locations l
        union all select y.id from public.appointment_types y
        union all select s.id from public.staff_profiles s
        union all select r.id from public.notification_recipients r))
    into v_hit_categories, v_hit_appointment_actions, v_hit_actions, v_hit_actors, v_hit_people,
      v_hit_settings
    from chosen;
  end if;

  -- Find the page from the indexes, then read only its rows in full.
  with keys as materialized (
    select e.source, e.id from public.portal_activity_entries e
    where (v_admin or e.category in ('appointments', 'requests', 'schedule')
        or (e.category = 'sign_ins' and lower(e.actor_email) = lower(v_viewer.email)))
      and (p_categories is null or e.category = any (p_categories))
      and (p_appointment_actions is null or e.category <> 'appointments'
        or e.appointment_action = any (p_appointment_actions))
      and (p_provider_id is null or e.provider_id = p_provider_id or e.prior_provider_id = p_provider_id)
      and e.occurred_at >= v_from and e.occurred_at < v_until
      and (v_hits is null or (
        -- The rarest word, against plain lists. An audit row's patient comes from its request.
        (e.category = any (v_hit_categories)
          or e.appointment_action = any (v_hit_appointment_actions)
          or e.action = any (v_hit_actions)
          or (v_hit_actors is not null and lower(e.actor_email) = any (v_hit_actors))
          or (v_hit_people is not null and (e.request_id = any (v_hit_people)
            or (e.source <> 'audit' and e.patient_id = any (v_hit_people))))
          or (v_hit_settings is not null and (e.provider_id = any (v_hit_settings)
            or e.prior_provider_id = any (v_hit_settings) or e.location_id = any (v_hit_settings)
            or e.appointment_type_id = any (v_hit_settings) or e.subject_staff_id = any (v_hit_settings)
            or e.recipient_id = any (v_hit_settings))))
        -- Then every word.
        and (v_full = 1 or (coalesce((v_hits ->> lower(e.actor_email))::integer, 0)
          | coalesce((v_hits ->> e.patient_id::text)::integer, 0)
          | coalesce((v_hits ->> e.request_id::text)::integer, 0)
          | coalesce((v_hits ->> e.provider_id::text)::integer, 0)
          | coalesce((v_hits ->> e.prior_provider_id::text)::integer, 0)
          | coalesce((v_hits ->> e.location_id::text)::integer, 0)
          | coalesce((v_hits ->> e.appointment_type_id::text)::integer, 0)
          | coalesce((v_hits ->> e.subject_staff_id::text)::integer, 0)
          | coalesce((v_hits ->> e.recipient_id::text)::integer, 0)
          | coalesce((v_hits ->> ('c:' || e.category))::integer, 0)
          | coalesce((v_hits ->> ('a:' || e.appointment_action))::integer, 0)
          | coalesce((v_hits ->> ('x:' || e.action))::integer, 0)) = v_full)))
      and (e.occurred_at, e.id) < (coalesce(p_before_at, 'infinity'::timestamptz),
        coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    order by e.occurred_at desc, e.id desc
    limit p_limit + 1
  ), page as (
    select e.*, row_number() over (order by e.occurred_at desc, e.id desc) as n
    from keys k join public.portal_activity_entries e on e.source = k.source and e.id = k.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'source', g.source,
      'id', g.id,
      'occurredAt', g.occurred_at,
      'category', g.category,
      'action', g.action,
      'appointmentAction', g.appointment_action,
      'via', case
        when g.source = 'scheduling' and g.action = 'undo' then 'undo'
        when g.source = 'audit' and a.detail ->> 'command' = 'undo_latest_transition' then 'undo'
        when g.source = 'audit' and a.source = 'system' then 'system'
      end,
      'actorEmail', g.actor_email,
      'actorName', (select s.display_name from public.staff_profiles s where s.email = g.actor_email),
      'patientId', g.patient_id,
      'patientName', (select p.name from public.patients p where p.id = g.patient_id),
      'requestId', g.request_id,
      'requestName', (select q.name from public.requests q where q.id = g.request_id),
      'appointmentId', c.appointment_id,
      'providerId', g.provider_id,
      'providerName', (select v.name from public.scheduling_providers v where v.id = g.provider_id),
      'priorProviderId', g.prior_provider_id,
      'priorProviderName', (select v.name from public.scheduling_providers v where v.id = g.prior_provider_id),
      'locationId', g.location_id,
      'locationName', (select l.name from public.scheduling_locations l where l.id = g.location_id),
      'appointmentTypeId', g.appointment_type_id,
      'appointmentTypeName', (select y.name from public.appointment_types y where y.id = g.appointment_type_id),
      'appointmentStart', case when c.entity = 'appointment'
        then coalesce(c.after_record, c.before_record) -> 'starts_at' end,
      'priorAppointmentStart', case when c.entity = 'appointment'
        and c.before_record -> 'starts_at' is distinct from c.after_record -> 'starts_at'
        then c.before_record -> 'starts_at' end,
      'subjectStaffName', (select s.display_name from public.staff_profiles s where s.id = g.subject_staff_id),
      'recipientEmail', (select n.email from public.notification_recipients n where n.id = g.recipient_id),
      'entity', coalesce(a.entity, c.entity, 'patient'),
      'entityId', coalesce(a.entity_id, c.entity_id, pr.patient_id),
      'detail', a.detail,
      'before', coalesce(c.before_record, pr.before_record),
      'after', coalesce(c.after_record, pr.after_record)
    ) order by g.n) filter (where g.n <= p_limit), '[]'::jsonb),
    count(*),
    (select jsonb_build_object('occurredAt', l.occurred_at, 'id', l.id) from page l where l.n = p_limit)
  into v_rows, v_count, v_last
  from page g
  left join public.audit_log a on g.source = 'audit' and a.id = g.id
  left join public.scheduling_changes c on g.source = 'scheduling' and c.id = g.id
  left join public.patient_revisions pr on g.source = 'patient' and pr.id = g.id;

  -- The first page says how many rows the viewer could see that the filters hide. Unfiltered,
  -- nothing is hidden and nothing needs counting.
  if p_before_at is null then
    if p_categories is null and p_appointment_actions is null and p_provider_id is null
      and p_from is null and p_to is null and v_tokens is null then
      v_counts := jsonb_build_object('hidden', 0);
    else
      select count(*) into v_total from public.portal_activity_entries e
        where (v_admin or e.category in ('appointments', 'requests', 'schedule')
            or (e.category = 'sign_ins' and lower(e.actor_email) = lower(v_viewer.email)));
      -- The same filters as the page above.
      select count(*) into v_matching from public.portal_activity_entries e
        where (v_admin or e.category in ('appointments', 'requests', 'schedule')
            or (e.category = 'sign_ins' and lower(e.actor_email) = lower(v_viewer.email)))
          and (p_categories is null or e.category = any (p_categories))
          and (p_appointment_actions is null or e.category <> 'appointments'
            or e.appointment_action = any (p_appointment_actions))
          and (p_provider_id is null or e.provider_id = p_provider_id or e.prior_provider_id = p_provider_id)
          and e.occurred_at >= v_from and e.occurred_at < v_until
          and (v_hits is null or (
            -- The rarest word, against plain lists. An audit row's patient comes from its request.
            (e.category = any (v_hit_categories)
              or e.appointment_action = any (v_hit_appointment_actions)
              or e.action = any (v_hit_actions)
              or (v_hit_actors is not null and lower(e.actor_email) = any (v_hit_actors))
              or (v_hit_people is not null and (e.request_id = any (v_hit_people)
                or (e.source <> 'audit' and e.patient_id = any (v_hit_people))))
              or (v_hit_settings is not null and (e.provider_id = any (v_hit_settings)
                or e.prior_provider_id = any (v_hit_settings) or e.location_id = any (v_hit_settings)
                or e.appointment_type_id = any (v_hit_settings) or e.subject_staff_id = any (v_hit_settings)
                or e.recipient_id = any (v_hit_settings))))
            -- Then every word.
            and (v_full = 1 or (coalesce((v_hits ->> lower(e.actor_email))::integer, 0)
              | coalesce((v_hits ->> e.patient_id::text)::integer, 0)
              | coalesce((v_hits ->> e.request_id::text)::integer, 0)
              | coalesce((v_hits ->> e.provider_id::text)::integer, 0)
              | coalesce((v_hits ->> e.prior_provider_id::text)::integer, 0)
              | coalesce((v_hits ->> e.location_id::text)::integer, 0)
              | coalesce((v_hits ->> e.appointment_type_id::text)::integer, 0)
              | coalesce((v_hits ->> e.subject_staff_id::text)::integer, 0)
              | coalesce((v_hits ->> e.recipient_id::text)::integer, 0)
              | coalesce((v_hits ->> ('c:' || e.category))::integer, 0)
              | coalesce((v_hits ->> ('a:' || e.appointment_action))::integer, 0)
              | coalesce((v_hits ->> ('x:' || e.action))::integer, 0)) = v_full)));
      v_counts := jsonb_build_object('hidden', v_total - v_matching);
    end if;
  end if;

  return jsonb_build_object('ok', true,
    'rows', v_rows,
    'nextCursor', case when v_count > p_limit then v_last end,
    'counts', v_counts);
end;
$$;

-- portal_activity_rows is no longer used. It stays for now because branches that share a Preview
-- database still check that it exists; a later migration drops it once they have this change.
drop index public.audit_log_activity_idx;
alter index public.audit_log_activity_new_idx rename to audit_log_activity_idx;
drop index public.scheduling_changes_occurred_idx;
alter index public.scheduling_changes_occurred_new_idx rename to scheduling_changes_occurred_idx;
