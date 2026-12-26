-- Squashed RPCs for request workflow, print packets, staff intake, data lifecycle, staff tours,
-- patients, billing, clinical records, worklists, people search, and the activity log.

-- Keep the deploy-overlap RPCs compatible with the authoritative vocabulary.
create or replace function public.portal_update_request_status(p_actor_email text,p_request_id uuid,p_next_status text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare old_status text; next_status text; now_at timestamptz:=pg_catalog.statement_timestamp();
begin
  if p_next_status not in ('new','contacted','scheduled','closed') then raise exception 'Unknown request status' using errcode='22023'; end if;
  if p_next_status='closed' then raise exception 'A typed closure reason is required' using errcode='23514'; end if;
  next_status:=case when p_next_status='scheduled' then 'booked' else p_next_status end;
  select status into old_status from public.requests where id=p_request_id for update;
  if not found then raise exception 'Request not found' using errcode='P0002'; end if;
  if old_status=next_status then return false; end if;
  update public.requests set status=next_status,version=version+1,follow_up_at=null,
    closure_disposition=null,closed_at=null,record_handoff_at=case when next_status='booked' then now_at end,
    closure_reason=null,closure_provenance=null,legacy_review_required=false where id=p_request_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail)
  values(p_actor_email,'request.status_change','requests',p_request_id,'staff',pg_catalog.gen_random_uuid(),
    pg_catalog.jsonb_build_object('from',old_status,'to',next_status,'retention_clock_reset',old_status='closed','legacy_unclassified_close',false));
  return true;
end;
$$;
revoke execute on function public.portal_update_request_status(p_actor_email text, p_request_id uuid, p_next_status text) from public, anon, authenticated;
grant execute on function public.portal_update_request_status(p_actor_email text, p_request_id uuid, p_next_status text) to service_role;

create or replace function public.portal_close_request(p_actor_email text,p_request_id uuid,p_disposition text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare old_status text; old_disposition text; now_at timestamptz:=pg_catalog.statement_timestamp();
begin
  if p_disposition not in ('unconverted','converted') then raise exception 'Invalid closure disposition' using errcode='22023'; end if;
  if p_disposition='unconverted' then raise exception 'A typed closure reason is required' using errcode='23514'; end if;
  select status,closure_disposition into old_status,old_disposition from public.requests where id=p_request_id for update;
  if not found then raise exception 'Request not found' using errcode='P0002'; end if;
  if old_status='booked' then return false; end if;
  update public.requests set status='booked',version=version+1,follow_up_at=null,closure_disposition=null,
    closed_at=null,record_handoff_at=now_at,closure_reason=null,closure_provenance=null,legacy_review_required=false where id=p_request_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail)
  values(p_actor_email,'request.close','requests',p_request_id,'staff',pg_catalog.gen_random_uuid(),
    pg_catalog.jsonb_build_object('from',old_status,'previous_disposition',old_disposition,'disposition',p_disposition,'record_handoff_verified',true));
  return true;
end;
$$;
revoke execute on function public.portal_close_request(p_actor_email text, p_request_id uuid, p_disposition text) from public, anon, authenticated;
grant execute on function public.portal_close_request(p_actor_email text, p_request_id uuid, p_disposition text) to service_role;

-- Keep the overlap RPC from introducing date-less Contacted work while the
-- authoritative command path rolls out.
create or replace function public.portal_log_call_outcome(
  p_actor_email text,
  p_request_id uuid,
  p_outcome text,
  p_note text default null,
  p_follow_up_at timestamptz default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.requests%rowtype;
  ns text;
  nf timestamptz;
  nr text;
  now_at timestamptz := pg_catalog.statement_timestamp();
  event_id uuid;
  note_length integer;
  seq bigint;
begin
  if p_outcome is null or p_outcome not in (
    'booked', 'scheduled_transferred', 'reached_follow_up', 'voicemail',
    'no_answer', 'wont_schedule', 'not_actionable'
  ) then
    raise exception 'Unknown call outcome' using errcode = '22023';
  end if;
  if p_outcome in ('reached_follow_up', 'voicemail', 'no_answer')
    and p_follow_up_at is null
  then
    raise exception 'A call-again time is required for Contacted work' using errcode = '22023';
  end if;
  if p_follow_up_at is not null
    and p_outcome in ('booked', 'scheduled_transferred', 'wont_schedule', 'not_actionable')
  then
    raise exception 'This outcome cannot have a follow-up time' using errcode = '22023';
  end if;
  if p_note is not null then
    note_length := pg_catalog.char_length(p_note);
    if p_note = '' or p_note <> pg_catalog.btrim(p_note) or note_length not between 1 and 2000 then
      raise exception 'Notes must be 1-2000 trimmed characters' using errcode = '22023';
    end if;
  end if;

  select * into r from public.requests where id = p_request_id for update;
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
  select coalesce(pg_catalog.max((meta #>> '{lifecycle,sequence}')::bigint), 0) + 1
    into seq
    from public.request_events
    where request_id = p_request_id
      and type = 'call_outcome'
      and pg_catalog.jsonb_typeof(meta #> '{lifecycle,sequence}') = 'number'
      and meta #>> '{lifecycle,sequence}' ~ '^[0-9]+$';
  ns := case
    when p_outcome in ('booked', 'scheduled_transferred') then 'booked'
    when p_outcome in ('wont_schedule', 'not_actionable') then 'closed'
    else 'contacted'
  end;
  nf := case when ns = 'contacted' then p_follow_up_at end;
  nr := case when p_outcome in ('wont_schedule', 'not_actionable') then p_outcome end;
  update public.requests
  set status = ns,
      version = version + 1,
      follow_up_at = nf,
      closure_disposition = null,
      closed_at = case when ns = 'closed' then now_at end,
      record_handoff_at = case when ns = 'booked' then now_at end,
      closure_reason = nr,
      closure_provenance = null,
      legacy_review_required = false
  where id = p_request_id;
  insert into public.request_events(request_id, type, status, meta)
  values (
    p_request_id,
    'call_outcome',
    'recorded',
    pg_catalog.jsonb_build_object(
      'outcome', p_outcome,
      'author_email', p_actor_email,
      'lifecycle', pg_catalog.jsonb_build_object(
        'version', 1,
        'sequence', seq,
        'before', pg_catalog.jsonb_build_object(
          'status', r.status,
          'follow_up_at', r.follow_up_at,
          'closure_disposition', r.closure_disposition,
          'closed_at', r.closed_at,
          'record_handoff_at', r.record_handoff_at,
          'closure_reason', r.closure_reason,
          'closure_provenance', r.closure_provenance,
          'legacy_review_required', r.legacy_review_required
        ),
        'after', pg_catalog.jsonb_build_object(
          'status', ns,
          'follow_up_at', nf,
          'closure_disposition', null,
          'closed_at', case when ns = 'closed' then now_at end,
          'record_handoff_at', case when ns = 'booked' then now_at end,
          'closure_reason', nr,
          'closure_provenance', null,
          'legacy_review_required', false
        )
      )
    ) || case
      when p_follow_up_at is not null then pg_catalog.jsonb_build_object('follow_up_at', p_follow_up_at)
      else '{}'::jsonb
    end
  ) returning id into event_id;
  if p_note is not null then
    insert into public.request_events(request_id, type, status, meta)
    values (p_request_id, 'note', 'recorded', pg_catalog.jsonb_build_object('text', p_note, 'author_email', p_actor_email));
  end if;
  insert into public.audit_log(actor_email, action, entity, entity_id, source, correlation_id, detail)
  values (
    p_actor_email,
    'request.call_outcome',
    'requests',
    p_request_id,
    'staff',
    pg_catalog.gen_random_uuid(),
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'outcome', p_outcome,
      'from', r.status,
      'to', ns,
      'previous_disposition', r.closure_disposition,
      'disposition', null,
      'note_attached', p_note is not null,
      'note_length', note_length,
      'follow_up_at', p_follow_up_at,
      'retention_clock_reset', r.status = 'closed' and ns <> 'closed',
      'record_handoff_verified', ns = 'booked'
    ))
  );
  return event_id;
end;
$$;
revoke execute on function public.portal_log_call_outcome(p_actor_email text, p_request_id uuid, p_outcome text, p_note text, p_follow_up_at timestamp with time zone) from public, anon, authenticated;
grant execute on function public.portal_log_call_outcome(p_actor_email text, p_request_id uuid, p_outcome text, p_note text, p_follow_up_at timestamp with time zone) to service_role;

create or replace function public.portal_undo_call_outcome(p_actor_email text,p_request_id uuid,p_event_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare cur public.requests%rowtype; ev public.request_events%rowtype; life jsonb; bef jsonb; aft jsonb; outcome text; seq bigint;
  bs text; bf timestamptz; bd text; bc timestamptz; bh timestamptz; br text; bp text; bl boolean;
  as_ text; af timestamptz; ad text; ac timestamptz; ah timestamptz; ar text; ap text; al boolean; undo_id uuid;
begin
  if p_actor_email is null or pg_catalog.btrim(p_actor_email)='' or p_request_id is null or p_event_id is null then raise exception 'Actor, request, and outcome event are required' using errcode='22023'; end if;
  select * into cur from public.requests where id=p_request_id for update; if not found then raise exception 'Request not found' using errcode='P0002'; end if;
  select * into ev from public.request_events where id=p_event_id for update;
  if not found or ev.request_id<>p_request_id or ev.type<>'call_outcome' then raise exception 'Outcome event not found' using errcode='P0002'; end if;
  if ev.status<>'recorded' then raise exception 'Outcome save is no longer undoable' using errcode='55000'; end if;
  outcome:=ev.meta->>'outcome'; life:=ev.meta->'lifecycle'; bef:=life->'before'; aft:=life->'after';
  if outcome is null or outcome not in ('booked','scheduled_transferred','reached_follow_up','voicemail','no_answer','wont_schedule','not_actionable')
    or pg_catalog.jsonb_typeof(life)<>'object' or life->>'version'<>'1' or pg_catalog.jsonb_typeof(life->'sequence')<>'number'
    or life->>'sequence'!~'^[0-9]+$' or pg_catalog.jsonb_typeof(bef)<>'object' or pg_catalog.jsonb_typeof(aft)<>'object'
    or not bef?&array['status','follow_up_at','closure_disposition','closed_at','record_handoff_at'] or not aft?&array['status','follow_up_at','closure_disposition','closed_at','record_handoff_at']
    or bef->>'status' not in ('new','contacted','scheduled','booked','closed') or aft->>'status' not in ('new','contacted','scheduled','booked','closed')
  then raise exception 'Outcome event has an invalid lifecycle snapshot' using errcode='22023'; end if;
  begin
    seq:=(life->>'sequence')::bigint; bs:=bef->>'status'; bf:=(bef->>'follow_up_at')::timestamptz; bd:=bef->>'closure_disposition'; bc:=(bef->>'closed_at')::timestamptz; bh:=(bef->>'record_handoff_at')::timestamptz;
    br:=bef->>'closure_reason'; bp:=bef->>'closure_provenance'; bl:=coalesce((bef->>'legacy_review_required')::boolean,false);
    as_:=aft->>'status'; af:=(aft->>'follow_up_at')::timestamptz; ad:=aft->>'closure_disposition'; ac:=(aft->>'closed_at')::timestamptz; ah:=(aft->>'record_handoff_at')::timestamptz;
    ar:=aft->>'closure_reason'; ap:=aft->>'closure_provenance'; al:=coalesce((aft->>'legacy_review_required')::boolean,false);
  exception when others then raise exception 'Outcome event has an invalid lifecycle snapshot' using errcode='22023'; end;
  -- Normalize both historical snapshots for comparison/restoration.
  if as_='scheduled' or (as_='closed' and ad='converted') then as_:='booked'; af:=null; ah:=coalesce(ah,ac,ev.created_at); ac:=null; ad:=null; ar:=null; ap:=null; al:=false;
  elsif as_='closed' and ad='unconverted' and ar is null then ad:=null; ap:='migration_unconverted'; al:=false; end if;
  if bs='scheduled' or (bs='closed' and bd='converted') then bs:='booked'; bf:=null; bh:=coalesce(bh,bc,ev.created_at); bc:=null; bd:=null; br:=null; bp:=null; bl:=false;
  elsif bs='closed' and bd='unconverted' and br is null then bd:=null; bp:='migration_unconverted'; bl:=false; end if;
  if exists(select 1 from public.request_events x where x.request_id=p_request_id and x.type='call_outcome' and x.status='recorded' and x.id<>p_event_id and pg_catalog.jsonb_typeof(x.meta#>'{lifecycle,sequence}')='number' and x.meta#>>'{lifecycle,sequence}'~'^[0-9]+$' and (x.meta#>>'{lifecycle,sequence}')::bigint>=seq) then raise exception 'A later outcome save supersedes this undo' using errcode='55000'; end if;
  if cur.status is distinct from as_ or cur.follow_up_at is distinct from af or cur.closed_at is distinct from ac or cur.record_handoff_at is distinct from ah or cur.closure_reason is distinct from ar or cur.closure_provenance is distinct from ap or cur.legacy_review_required is distinct from al then raise exception 'The request lifecycle has changed since this save' using errcode='55000'; end if;
  update public.requests set status=bs,version=version+1,follow_up_at=bf,closure_disposition=bd,closed_at=bc,record_handoff_at=bh,closure_reason=br,closure_provenance=bp,legacy_review_required=bl where id=p_request_id;
  update public.request_events set status='undone' where id=p_event_id and status='recorded'; if not found then raise exception 'Outcome save is no longer undoable' using errcode='55000'; end if;
  insert into public.request_events(request_id,type,status,meta) values(p_request_id,'call_outcome_undo','recorded',pg_catalog.jsonb_build_object('target_event_id',p_event_id,'outcome',outcome,'author_email',p_actor_email,'restored_status',bs)) returning id into undo_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail) values(p_actor_email,'request.call_outcome_undo','requests',p_request_id,'staff',pg_catalog.gen_random_uuid(),pg_catalog.jsonb_build_object('target_event_id',p_event_id,'undo_event_id',undo_id,'outcome',outcome,'from',as_,'to',bs,'restored_lifecycle',pg_catalog.jsonb_build_object('status',bs,'follow_up_at',bf,'closure_disposition',bd,'closed_at',bc,'record_handoff_at',bh)));
  return pg_catalog.jsonb_build_object('status',bs);
end;
$$;
revoke execute on function public.portal_undo_call_outcome(p_actor_email text, p_request_id uuid, p_event_id uuid) from public, anon, authenticated;
grant execute on function public.portal_undo_call_outcome(p_actor_email text, p_request_id uuid, p_event_id uuid) to service_role;

create or replace function public.portal_apply_request_command(
  p_actor_email text,
  p_request_id uuid,
  p_expected_version bigint,
  p_idempotency_key uuid,
  p_fingerprint text,
  p_decision jsonb,
  p_note text default null,
  p_transition_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v public.requests%rowtype;
  r public.request_command_receipts%rowtype;
  t public.request_transitions%rowtype;
  n jsonb;
  cmd text;
  now_at timestamptz;
  next_state text;
  next_call_again_at timestamptz;
  next_booking_confirmed_at timestamptz;
  next_appointment_at timestamptz;
  next_closed_at timestamptz;
  next_closure_reason text;
  next_closure_disposition text;
  next_closure_provenance text;
  next_legacy_review_required boolean;
  next_reason_code text;
begin
  select * into r
  from public.request_command_receipts
  where request_id = p_request_id and idempotency_key = p_idempotency_key;
  if found then
    return case
      when r.fingerprint = p_fingerprint then r.result
      else '{"ok":false,"code":"idempotency_conflict"}'::jsonb
    end;
  end if;
  if p_decision is null or pg_catalog.jsonb_typeof(p_decision) <> 'object' then
    return '{"ok":false,"code":"invalid_command"}'::jsonb;
  end if;
  cmd := p_decision ->> 'command';
  begin
    now_at := (p_decision ->> 'occurredAt')::timestamptz;
  exception when others then
    return '{"ok":false,"code":"invalid_command"}'::jsonb;
  end;
  if cmd is null or now_at is null then
    return '{"ok":false,"code":"invalid_command"}'::jsonb;
  end if;

  select * into v from public.requests where id = p_request_id for update;
  if not found then return '{"ok":false,"code":"not_found"}'::jsonb; end if;
  -- Another copy of this save may have completed while this caller waited for
  -- the request lock. Replay it before comparing the now-advanced version.
  select * into r
  from public.request_command_receipts
  where request_id = p_request_id and idempotency_key = p_idempotency_key;
  if found then
    return case
      when r.fingerprint = p_fingerprint then r.result
      else '{"ok":false,"code":"idempotency_conflict"}'::jsonb
    end;
  end if;
  if v.version <> p_expected_version then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'code', 'stale_version',
      'current', pg_catalog.jsonb_build_object('state', v.status, 'version', v.version)
    );
  end if;

  if cmd = 'undo_latest_transition' then
    select * into t
    from public.request_transitions
    where id = p_transition_id and request_id = p_request_id;
    if not found
      or t.resulting_version <> v.version
      or t.occurred_at + interval '15 minutes' < now_at
      or t.id <> (
        select id from public.request_transitions
        where request_id = p_request_id
        order by resulting_version desc
        limit 1
      )
      or t.command in ('undo_latest_transition', 'classify_legacy_closure')
    then
      return '{"ok":false,"code":"undo_unavailable"}'::jsonb;
    end if;
    -- appointmentAt is deliberately absent from this required-key list. Snapshots
    -- written before this migration do not carry the key, and an absent key reads
    -- as null, which is the correct value to restore for them. Requiring it would
    -- make every in-flight request un-undoable the moment this deploys.
    if pg_catalog.jsonb_typeof(t.prior_snapshot) <> 'object'
      or not (t.prior_snapshot ?& array[
        'state', 'callAgainAt', 'bookingConfirmedAt', 'closedAt', 'closureReason',
        'legacyReviewRequired'
      ])
    then
      return '{"ok":false,"code":"undo_unavailable"}'::jsonb;
    end if;
    begin
      next_state := t.prior_snapshot ->> 'state';
      next_call_again_at := (t.prior_snapshot ->> 'callAgainAt')::timestamptz;
      next_booking_confirmed_at := (t.prior_snapshot ->> 'bookingConfirmedAt')::timestamptz;
      next_appointment_at := (t.prior_snapshot ->> 'appointmentAt')::timestamptz;
      next_closed_at := (t.prior_snapshot ->> 'closedAt')::timestamptz;
      next_closure_reason := t.prior_snapshot ->> 'closureReason';
      next_closure_disposition := t.prior_snapshot ->> 'closureDisposition';
      next_closure_provenance := t.prior_snapshot ->> 'closureProvenance';
      next_legacy_review_required := (t.prior_snapshot ->> 'legacyReviewRequired')::boolean;
    exception when others then
      return '{"ok":false,"code":"undo_unavailable"}'::jsonb;
    end;
    if next_state not in ('new', 'contacted', 'booked', 'closed')
      or next_legacy_review_required is null
      or (next_state <> 'booked' and next_appointment_at is not null)
      or (next_state = 'new' and (
        next_call_again_at is not null or next_booking_confirmed_at is not null
        or next_closed_at is not null or next_closure_reason is not null
        or next_legacy_review_required
      ))
      or (next_state = 'contacted' and (
        next_booking_confirmed_at is not null or next_closed_at is not null
        or next_closure_reason is not null or next_legacy_review_required
      ))
      or (next_state = 'booked' and (
        next_call_again_at is not null or next_booking_confirmed_at is null
        or next_closed_at is not null or next_closure_reason is not null
        or next_legacy_review_required
      ))
      or (next_state = 'closed' and (
        next_call_again_at is not null or next_booking_confirmed_at is not null
        or (next_legacy_review_required and (
          next_closed_at is not null or next_closure_reason is not null
        ))
        or (not next_legacy_review_required and (
          next_closed_at is null
          or (
            next_closure_reason is null
            and next_closure_provenance is distinct from 'migration_unconverted'
          )
          or next_closure_reason not in ('not_actionable', 'wont_schedule', 'no_further_contact')
        ))
      ))
    then
      return '{"ok":false,"code":"undo_unavailable"}'::jsonb;
    end if;
    next_reason_code := null;
  else
    begin
      next_state := p_decision ->> 'state';
      next_call_again_at := (p_decision ->> 'callAgainAt')::timestamptz;
      next_booking_confirmed_at := (p_decision ->> 'bookingConfirmedAt')::timestamptz;
      next_appointment_at := (p_decision ->> 'appointmentAt')::timestamptz;
      next_closed_at := (p_decision ->> 'closedAt')::timestamptz;
      next_closure_reason := p_decision ->> 'closureReason';
      next_closure_disposition := null;
      next_legacy_review_required := (p_decision ->> 'legacyReviewRequired')::boolean;
      next_reason_code := p_decision ->> 'reasonCode';
    exception when others then
      return '{"ok":false,"code":"invalid_command"}'::jsonb;
    end;
    if cmd = 'record_contact_attempt' then
      if v.status not in ('new', 'contacted')
        or next_state is distinct from 'contacted'
        or next_reason_code is null
        or next_reason_code not in ('reached_follow_up', 'voicemail', 'no_answer')
        or next_call_again_at is null
        or p_decision ->> 'callAgainAt' is distinct from pg_catalog.btrim(p_decision ->> 'callAgainAt')
        or p_decision ->> 'bookingConfirmedAt' is not null
        or p_decision ->> 'appointmentAt' is not null
        or p_decision ->> 'closedAt' is not null
        or p_decision ->> 'closureReason' is not null
        or p_decision ->> 'legacyReviewRequired' is distinct from 'false'
      then
        return '{"ok":false,"code":"invalid_command"}'::jsonb;
      end if;
    elsif cmd = 'record_contact_and_close' then
      if v.status not in ('new', 'contacted')
        or next_state is distinct from 'closed'
        or next_reason_code is null
        or next_reason_code not in ('reached', 'voicemail', 'no_answer')
        or next_call_again_at is not null
        or next_booking_confirmed_at is not null
        or next_appointment_at is not null
        or next_closed_at is distinct from now_at
        or next_closure_reason is distinct from 'no_further_contact'
        or p_decision ->> 'legacyReviewRequired' is distinct from 'false'
      then
        return '{"ok":false,"code":"invalid_command"}'::jsonb;
      end if;
    elsif cmd = 'confirm_booking_handoff' then
      -- The portal owns the calendar, so a booking states when. A booking whose
      -- time is unknown is exactly the gap this migration closes.
      if v.status not in ('new', 'contacted')
        or next_state is distinct from 'booked'
        or next_booking_confirmed_at is null
        or next_appointment_at is null
        or p_decision ->> 'appointmentAt' is distinct from pg_catalog.btrim(p_decision ->> 'appointmentAt')
        or next_call_again_at is not null
        or p_decision ->> 'closedAt' is not null
        or p_decision ->> 'closureReason' is not null
        or next_reason_code is not null
        or p_decision ->> 'legacyReviewRequired' is distinct from 'false'
      then
        return '{"ok":false,"code":"invalid_command"}'::jsonb;
      end if;
    elsif cmd = 'close_request' then
      if p_decision ->> 'appointmentAt' is not null
        or next_closure_reason = 'no_further_contact'
      then
        return '{"ok":false,"code":"invalid_command"}'::jsonb;
      end if;
    elsif cmd = 'reopen_request' then
      if v.status not in ('booked', 'closed')
        or v.legacy_review_required
        or next_state is distinct from 'contacted'
        or next_call_again_at is null
        or p_decision ->> 'callAgainAt' is distinct from pg_catalog.btrim(p_decision ->> 'callAgainAt')
        or next_reason_code is not null
        or p_decision ->> 'bookingConfirmedAt' is not null
        or p_decision ->> 'appointmentAt' is not null
        or p_decision ->> 'closedAt' is not null
        or p_decision ->> 'closureReason' is not null
        or p_decision ->> 'legacyReviewRequired' is distinct from 'false'
      then
        return '{"ok":false,"code":"invalid_command"}'::jsonb;
      end if;
    elsif cmd = 'set_call_again' then
      if v.status <> 'contacted'
        or v.follow_up_at is not null
        or next_state is distinct from 'contacted'
        or next_call_again_at is null
        or p_decision ->> 'callAgainAt' is distinct from pg_catalog.btrim(p_decision ->> 'callAgainAt')
        or next_reason_code is not null
        or p_decision ->> 'bookingConfirmedAt' is not null
        or p_decision ->> 'appointmentAt' is not null
        or p_decision ->> 'closedAt' is not null
        or p_decision ->> 'closureReason' is not null
        or p_decision ->> 'legacyReviewRequired' is distinct from 'false'
      then
        return '{"ok":false,"code":"invalid_command"}'::jsonb;
      end if;
    elsif cmd = 'classify_legacy_closure' and next_closure_reason = 'no_further_contact' then
      return '{"ok":false,"code":"invalid_command"}'::jsonb;
    elsif next_state = 'contacted' then
      return '{"ok":false,"code":"invalid_command"}'::jsonb;
    end if;
    next_closure_provenance := case
      when next_state in ('new', 'contacted', 'booked') then null
      when cmd in ('close_request', 'record_contact_and_close', 'classify_legacy_closure') then null
      else v.closure_provenance
    end;
  end if;

  update public.requests
  set status = next_state,
      version = version + 1,
      follow_up_at = next_call_again_at,
      record_handoff_at = next_booking_confirmed_at,
      appointment_at = next_appointment_at,
      closed_at = next_closed_at,
      closure_reason = next_closure_reason,
      closure_disposition = next_closure_disposition,
      closure_provenance = next_closure_provenance,
      legacy_review_required = next_legacy_review_required
  where id = p_request_id and version = p_expected_version;
  if not found then raise exception 'workflow stale write' using errcode = '40001'; end if;
  if cmd = 'record_contact_attempt' then
    insert into public.request_events(request_id, type, status, meta)
    values (
      p_request_id,
      'contact_attempt',
      'recorded',
      pg_catalog.jsonb_build_object(
        'outcome', next_reason_code,
        'author_email', p_actor_email,
        'follow_up_at', next_call_again_at
      )
    );
  end if;
  if cmd = 'record_contact_and_close' then
    insert into public.request_events(request_id, type, status, meta, created_at)
    values (
      p_request_id, 'contact_completed', 'recorded',
      pg_catalog.jsonb_build_object(
        'outcome', next_reason_code,
        'closure_reason', next_closure_reason,
        'author_email', p_actor_email
      ),
      now_at
    );
  end if;
  if p_note is not null then
    insert into public.request_events(request_id, type, status, meta)
    values (p_request_id, 'note', 'recorded', pg_catalog.jsonb_build_object('text', p_note, 'author_email', p_actor_email));
  end if;
  insert into public.request_transitions(
    request_id,
    from_state,
    to_state,
    command,
    actor_email,
    resulting_version,
    idempotency_key,
    occurred_at,
    reason_code,
    compensates_transition_id,
    provenance,
    prior_snapshot,
    call_again_at,
    appointment_at
  ) values (
    p_request_id,
    v.status,
    next_state,
    cmd,
    p_actor_email,
    v.version + 1,
    p_idempotency_key,
    now_at,
    next_reason_code,
    case when cmd = 'undo_latest_transition' then p_transition_id end,
    case when cmd = 'classify_legacy_closure' then 'legacy_review' else 'staff' end,
    pg_catalog.jsonb_build_object(
      'state', v.status,
      'callAgainAt', v.follow_up_at,
      'bookingConfirmedAt', v.record_handoff_at,
      'appointmentAt', v.appointment_at,
      'closedAt', v.closed_at,
      'closureReason', v.closure_reason,
      'closureDisposition', v.closure_disposition,
      'closureProvenance', v.closure_provenance,
      'legacyReviewRequired', v.legacy_review_required
    ),
    case when cmd in ('reopen_request', 'set_call_again') then next_call_again_at end,
    case when cmd = 'confirm_booking_handoff' then next_appointment_at end
  );
  insert into public.audit_log(actor_email, action, entity, entity_id, source, correlation_id, detail)
  values (
    p_actor_email,
    'request.workflow_command',
    'requests',
    p_request_id,
    'staff',
    pg_catalog.gen_random_uuid(),
    pg_catalog.jsonb_build_object(
      'command', cmd,
      'from', v.status,
      'to', next_state,
      'resulting_version', v.version + 1
    )
  );
  n := pg_catalog.jsonb_build_object(
    'ok', true,
    'state', next_state,
    'version', v.version + 1,
    'callAgainAt', next_call_again_at,
    'appointmentAt', next_appointment_at,
    'undo', case
      when cmd in ('undo_latest_transition', 'classify_legacy_closure') then null
      else pg_catalog.jsonb_build_object(
        'transitionId', (
          select id from public.request_transitions
          where request_id = p_request_id and resulting_version = v.version + 1
        ),
        'command', cmd,
        'occurredAt', now_at,
        'expiresAt', now_at + interval '15 minutes'
      )
    end
  );
  insert into public.request_command_receipts(request_id, idempotency_key, fingerprint, result)
  values (p_request_id, p_idempotency_key, p_fingerprint, n);
  return n;
end;
$$;
revoke execute on function public.portal_apply_request_command(p_actor_email text, p_request_id uuid, p_expected_version bigint, p_idempotency_key uuid, p_fingerprint text, p_decision jsonb, p_note text, p_transition_id uuid) from public, anon, authenticated;
grant execute on function public.portal_apply_request_command(p_actor_email text, p_request_id uuid, p_expected_version bigint, p_idempotency_key uuid, p_fingerprint text, p_decision jsonb, p_note text, p_transition_id uuid) to service_role;

create function public.portal_execute_request_command(
  p_actor_email text,p_request_id uuid,p_expected_version bigint,p_idempotency_key uuid,p_fingerprint text,
  p_decision jsonb,p_note text default null,p_transition_id uuid default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_receipt public.request_command_receipts%rowtype;
begin
  perform 1 from public.requests where id=p_request_id for update;
  select * into v_receipt from public.request_command_receipts
    where request_id=p_request_id and idempotency_key=p_idempotency_key;
  if found then
    return case when v_receipt.fingerprint=p_fingerprint then v_receipt.result
      else jsonb_build_object('ok',false,'code','idempotency_conflict') end;
  end if;
  if exists(select 1 from public.appointments where source_request_id=p_request_id
      and request_workflow_managed and status<>'cancelled')
    or (p_decision->>'command'='undo_latest_transition' and exists(
      select 1 from public.scheduling_changes where request_transition_id=p_transition_id and request_id=p_request_id)) then
    return jsonb_build_object('ok',false,'code','illegal_transition');
  end if;
  return public.portal_apply_request_command(p_actor_email,p_request_id,p_expected_version,p_idempotency_key,
    p_fingerprint,p_decision,p_note,p_transition_id);
end;
$$;
revoke execute on function public.portal_execute_request_command(p_actor_email text, p_request_id uuid, p_expected_version bigint, p_idempotency_key uuid, p_fingerprint text, p_decision jsonb, p_note text, p_transition_id uuid) from public, anon, authenticated;
grant execute on function public.portal_execute_request_command(p_actor_email text, p_request_id uuid, p_expected_version bigint, p_idempotency_key uuid, p_fingerprint text, p_decision jsonb, p_note text, p_transition_id uuid) to service_role;

create function public.portal_create_request_with_outbox(p_request jsonb) returns uuid language plpgsql security invoker set search_path='' as $$
declare rid uuid;
begin
 insert into public.requests(name,phone,email,location,preferred_time,message,locale,source_path) values(p_request->>'name',p_request->>'phone',nullif(p_request->>'email',''),p_request->>'location',p_request->>'preferred_time',nullif(p_request->>'message',''),p_request->>'locale',p_request->>'source_path') returning id into rid;
 insert into public.request_events(request_id,type,status,meta) values(rid,'created','recorded','{}');
 insert into public.notification_outbox(request_id,kind,recipient_id) select rid,'new_request',id from public.notification_recipients where active;
 return rid;
end $$;
revoke execute on function public.portal_create_request_with_outbox(p_request jsonb) from public, anon, authenticated;
grant execute on function public.portal_create_request_with_outbox(p_request jsonb) to service_role;

create function public.portal_create_staff_request(
  p_actor_email text,
  p_idempotency_key uuid,
  p_request jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_email text;
  v_email text;
  v_fingerprint text;
  v_message text;
  v_name text;
  v_phone text;
  v_receipt public.staff_request_receipts%rowtype;
  v_request_id uuid;
begin
  v_actor_email := pg_catalog.lower(pg_catalog.btrim(p_actor_email));
  if p_actor_email is null
    or p_actor_email <> pg_catalog.btrim(p_actor_email)
    or v_actor_email = ''
    or pg_catalog.char_length(v_actor_email) > 254
    or v_actor_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or p_idempotency_key is null
  then
    raise exception 'Invalid staff request identity' using errcode = '22023';
  end if;

  if p_request is null
    or pg_catalog.jsonb_typeof(p_request) <> 'object'
    or not p_request ?& array['name', 'phone', 'email', 'location', 'preferred_time', 'message']
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_request)) <> 6
    or pg_catalog.jsonb_typeof(p_request->'name') <> 'string'
    or pg_catalog.jsonb_typeof(p_request->'phone') <> 'string'
    or pg_catalog.jsonb_typeof(p_request->'location') <> 'string'
    or pg_catalog.jsonb_typeof(p_request->'preferred_time') <> 'string'
    or pg_catalog.jsonb_typeof(p_request->'email') not in ('string', 'null')
    or pg_catalog.jsonb_typeof(p_request->'message') not in ('string', 'null')
  then
    raise exception 'Invalid staff request payload' using errcode = '22023';
  end if;

  v_name := p_request->>'name';
  v_phone := p_request->>'phone';
  v_email := nullif(p_request->>'email', '');
  v_message := nullif(p_request->>'message', '');

  if v_name <> pg_catalog.btrim(v_name)
    or v_name = ''
    or pg_catalog.char_length(v_name) > 120
    or v_phone <> pg_catalog.btrim(v_phone)
    or v_phone = ''
    or pg_catalog.char_length(v_phone) > 32
    or pg_catalog.char_length(pg_catalog.regexp_replace(v_phone, '[^0-9]', '', 'g')) < 10
    or (v_email is not null and (
      v_email <> pg_catalog.btrim(v_email)
      or pg_catalog.char_length(v_email) > 254
      or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    ))
    or (v_message is not null and (
      v_message <> pg_catalog.btrim(v_message)
      or pg_catalog.char_length(v_message) > 2000
    ))
    or p_request->>'location' not in ('any', 'tampa', 'lutz')
    or p_request->>'preferred_time' not in ('any', 'morning', 'afternoon')
  then
    raise exception 'Invalid staff request payload' using errcode = '22023';
  end if;

  v_fingerprint := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'email', v_email,
          'location', p_request->>'location',
          'message', v_message,
          'name', v_name,
          'phone', v_phone,
          'preferred_time', p_request->>'preferred_time'
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_idempotency_key::text, 0)
  );
  select * into v_receipt
  from public.staff_request_receipts
  where idempotency_key = p_idempotency_key;

  if found then
    if v_receipt.actor_email = v_actor_email
      and v_receipt.payload_fingerprint = v_fingerprint
    then
      return v_receipt.request_id;
    end if;
    raise exception 'Staff request idempotency conflict' using errcode = '23505';
  end if;

  insert into public.requests (
    name, phone, email, location, preferred_time, message, locale, source_path
  ) values (
    v_name,
    v_phone,
    v_email,
    p_request->>'location',
    p_request->>'preferred_time',
    v_message,
    'en',
    '/admin/requests/new'
  ) returning id into v_request_id;

  insert into public.request_events (request_id, type, status, meta)
  values (v_request_id, 'created', 'recorded', '{"origin":"staff"}'::jsonb);

  insert into public.audit_log (
    actor_email, action, entity, entity_id, source, correlation_id, detail
  ) values (
    v_actor_email,
    'request.create',
    'requests',
    v_request_id,
    'staff',
    pg_catalog.gen_random_uuid(),
    '{"origin":"staff"}'::jsonb
  );

  insert into public.staff_request_receipts (
    idempotency_key, actor_email, payload_fingerprint, request_id
  ) values (
    p_idempotency_key, v_actor_email, v_fingerprint, v_request_id
  );

  return v_request_id;
end;
$$;
revoke execute on function public.portal_create_staff_request(p_actor_email text, p_idempotency_key uuid, p_request jsonb) from public, anon, authenticated;
grant execute on function public.portal_create_staff_request(p_actor_email text, p_idempotency_key uuid, p_request jsonb) to service_role;

create or replace function public.portal_prepare_new_request_print_packet(p_actor_email text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_packet jsonb;
begin
  if p_actor_email is null
    or p_actor_email = ''
    or p_actor_email <> pg_catalog.btrim(p_actor_email)
    or pg_catalog.char_length(p_actor_email) > 254
  then
    raise exception 'Actor email must be 1-254 trimmed characters'
      using errcode = '22023';
  end if;

  with packet as materialized (
    select
      request.id,
      request.name,
      request.phone,
      request.email,
      request.location,
      request.preferred_time,
      request.message,
      request.locale,
      request.source_path,
      request.created_at
    from public.requests as request
    where request.status = 'new'
  ),
  snapshot as materialized (
    select
      pg_catalog.statement_timestamp() as generated_at,
      coalesce(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'id', packet.id,
            'name', packet.name,
            'phone', packet.phone,
            'email', packet.email,
            'location', packet.location,
            'preferred_time', packet.preferred_time,
            'message', packet.message,
            'locale', packet.locale,
            'source_path', packet.source_path,
            'created_at', packet.created_at
          ) order by packet.created_at asc, packet.id asc
        ),
        '[]'::jsonb
      ) as requests,
      pg_catalog.count(*) as row_count
    from packet
  ),
  audit as (
    insert into public.audit_log (
      actor_email,
      action,
      entity,
      entity_id,
      source,
      correlation_id,
      detail
    )
    select
      p_actor_email,
      'requests.print_new',
      'requests',
      null,
      'staff',
      pg_catalog.gen_random_uuid(),
      pg_catalog.jsonb_build_object(
        'row_count', snapshot.row_count,
        'status_filter', 'new'
      )
    from snapshot
    returning id
  )
  select pg_catalog.jsonb_build_object(
    'generated_at', snapshot.generated_at,
    'requests', snapshot.requests
  )
  into v_packet
  from snapshot
  cross join audit;

  return v_packet;
end;
$$;
revoke execute on function public.portal_prepare_new_request_print_packet(p_actor_email text) from public, anon, authenticated;
grant execute on function public.portal_prepare_new_request_print_packet(p_actor_email text) to service_role;

create or replace function public.portal_preview_data_lifecycle(
  p_now timestamptz
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'receipt_secrets', (
      select pg_catalog.count(*) from public.request_events
      where type = 'receipt' and created_at <= p_now - interval '1 hour'
        and meta ? 'token_hash'
    ),
    'rate_limits', (
      select pg_catalog.count(*) from private.intake_rate_limits
      where expires_at <= p_now
    ),
    'unconverted_requests', (
      select pg_catalog.count(*) from public.requests
      where status = 'closed' and not legacy_review_required
        and retention_hold_at is null
        and closed_at <= p_now - interval '180 days'
    ),
    'converted_requests', (
      select pg_catalog.count(*) from public.requests
      where status = 'booked' and not legacy_review_required
        and retention_hold_at is null
        and record_handoff_at <= p_now - interval '1 year'
        and appointment_at <= p_now - interval '1 year'
    ),
    'held_requests', (
      select pg_catalog.count(*) from public.requests
      where retention_hold_at is not null
    ),
    'legacy_unclassified_requests', (
      select pg_catalog.count(*) from public.requests
      where legacy_review_required
    ),
    'legacy_review_requests', (
      select pg_catalog.count(*) from public.requests
      where legacy_review_required
    ),
    'audits', (
      select pg_catalog.count(*) from public.audit_log as audit
      where audit.at <= p_now - interval '6 years'
        and not (
          audit.entity = 'requests' and exists (
            select 1 from public.requests as request
            where request.id = audit.entity_id
              and request.retention_hold_at is not null
          )
        )
    )
  );
$$;
revoke execute on function public.portal_preview_data_lifecycle(p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.portal_preview_data_lifecycle(p_now timestamp with time zone) to service_role;

create or replace function public.portal_run_data_lifecycle(
  p_actor_email text,
  p_now timestamptz
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_receipt_secrets integer;
  v_rate_limits integer;
  v_requests integer;
  v_audits integer;
  v_correlation_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_actor_email is null or pg_catalog.btrim(p_actor_email) = ''
    or p_now is null
    or p_now < pg_catalog.statement_timestamp() - interval '5 minutes'
    or p_now > pg_catalog.statement_timestamp() + interval '5 minutes'
  then
    raise exception 'Lifecycle actor and a current clock are required'
      using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(20260725, 170000);

  update public.request_events
  set status = case when status = 'issued' then 'expired' else status end,
      meta = meta - 'token_hash'
  where type = 'receipt' and created_at <= p_now - interval '1 hour'
    and meta ? 'token_hash';
  get diagnostics v_receipt_secrets = row_count;

  delete from private.intake_rate_limits where expires_at <= p_now;
  get diagnostics v_rate_limits = row_count;

  with eligible as materialized (
    select id, status, closure_reason, closure_provenance, closed_at,
      record_handoff_at, appointment_at
    from public.requests
    where not legacy_review_required
      and retention_hold_at is null
      and (
        (status = 'closed' and closed_at <= p_now - interval '180 days')
        or (status = 'booked'
          and record_handoff_at <= p_now - interval '1 year'
          and appointment_at <= p_now - interval '1 year')
      )
    for update skip locked
  ), logged as (
    insert into public.audit_log (
      actor_email, action, entity, entity_id, source, correlation_id, detail
    )
    select p_actor_email, 'request.retention_delete', 'requests', eligible.id,
      'system', v_correlation_id,
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'policy', 'workflow_calendar_v3', 'state', eligible.status,
        'closure_reason', eligible.closure_reason,
        'closure_provenance', eligible.closure_provenance,
        'closed_at', eligible.closed_at,
        'record_handoff_at', eligible.record_handoff_at,
        'appointment_at', eligible.appointment_at
      ))
    from eligible returning entity_id
  ), deleted as (
    delete from public.requests as request using logged
    where request.id = logged.entity_id returning request.id
  )
  select pg_catalog.count(*)::integer into v_requests from deleted;

  perform 1
  from public.audit_log as audit
  join public.requests as request
    on audit.entity = 'requests' and request.id = audit.entity_id
  where audit.at <= p_now - interval '6 years'
  for update of request;
  v_audits := private.portal_delete_expired_audits(p_actor_email, p_now, v_correlation_id);

  return pg_catalog.jsonb_build_object(
    'receipt_secrets_removed', v_receipt_secrets,
    'rate_limits_removed', v_rate_limits,
    'requests_removed', v_requests,
    'audits_removed', v_audits
  );
end;
$$;
revoke execute on function public.portal_run_data_lifecycle(p_actor_email text, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.portal_run_data_lifecycle(p_actor_email text, p_now timestamp with time zone) to service_role;

-- Records a tour as pending (started from Help), finished or skipped. A front desk account asking
-- for the admin tour is refused. Returns false when the record already says so.
create function public.portal_set_staff_tour(p_user_id uuid, p_tour text, p_status text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  v_profile_id uuid;
  v_email text;
  v_role text;
  v_current text;
begin
  if p_tour is null or p_tour not in ('front_desk','admin') then
    raise exception 'Unknown tour' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('pending','finished','skipped') then
    raise exception 'Unknown tour status' using errcode = '22023';
  end if;

  select id, email, role into v_profile_id, v_email, v_role
  from public.staff_profiles
  where user_id = p_user_id and active and onboarded_at is not null
  for update;
  if not found then
    raise exception 'Active onboarded staff profile not found' using errcode = 'P0002';
  end if;
  if v_role <> 'admin' and p_tour <> 'front_desk' then
    raise exception 'That tour is not open to this account' using errcode = '42501';
  end if;

  select status into v_current from public.staff_tours
  where staff_user_id = p_user_id and tour = p_tour;
  if v_current is not distinct from p_status then
    return false;
  end if;

  insert into public.staff_tours as t (staff_user_id,tour,status,recorded_at)
  values (p_user_id,p_tour,p_status,statement_timestamp())
  on conflict (staff_user_id,tour) do update
    set status = excluded.status, recorded_at = excluded.recorded_at;

  insert into public.audit_log (actor_email,action,entity,entity_id,source,correlation_id,detail)
  values (
    v_email,
    case p_status
      when 'pending' then 'staff.tour_restart'
      when 'finished' then 'staff.tour_complete'
      else 'staff.tour_dismiss'
    end,
    'staff_profiles',
    v_profile_id,
    'staff',
    pg_catalog.gen_random_uuid(),
    pg_catalog.jsonb_build_object('tour', p_tour, 'status', p_status)
  );
  return true;
end;
$$;
revoke execute on function public.portal_set_staff_tour(p_user_id uuid, p_tour text, p_status text) from public, anon, authenticated;
grant execute on function public.portal_set_staff_tour(p_user_id uuid, p_tour text, p_status text) to service_role;

create function public.portal_execute_patient_command(
  p_actor_id uuid,
  p_idempotency_key uuid,
  p_fingerprint text,
  p_command jsonb
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_staff public.staff_profiles%rowtype;
  v_patient public.patients%rowtype;
  v_before jsonb;
  v_receipt public.patient_command_receipts%rowtype;
  v_kind text;
  v_fields jsonb;
  v_patient_id uuid;
  v_request_id uuid;
  v_linked_patient uuid;
  v_version bigint;
  v_archived boolean;
  v_birth_date date;
  v_now timestamptz;
  v_result jsonb;
begin
  -- A deactivation either precedes this decision or waits for it to commit.
  select * into v_staff from public.staff_profiles
  where user_id = p_actor_id and active and onboarded_at is not null for share;
  if not found then return jsonb_build_object('ok', false, 'code', 'unauthorized'); end if;
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_command) is distinct from 'object' then
    return jsonb_build_object('ok', false, 'code', 'invalid_command');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'wgi:patient-command:' || p_idempotency_key::text, 0));
  select * into v_receipt from public.patient_command_receipts where idempotency_key = p_idempotency_key;
  if found then
    if v_receipt.actor_id <> p_actor_id or v_receipt.fingerprint <> p_fingerprint then
      return jsonb_build_object('ok', false, 'code', 'idempotency_conflict');
    end if;
    return v_receipt.result;
  end if;

  v_kind := p_command ->> 'kind';
  if v_kind is null or v_kind not in ('create', 'update', 'set_archived', 'link_request', 'unlink_request') then
    return jsonb_build_object('ok', false, 'code', 'invalid_command');
  end if;
  if v_kind = 'create' then
    if not (p_command ? 'patient') or p_command - array['kind', 'patient', 'requestId'] <> '{}'::jsonb then
      return jsonb_build_object('ok', false, 'code', 'invalid_command');
    end if;
  else
    if not (p_command ?& array['patientId', 'expectedVersion'])
      or jsonb_typeof(p_command -> 'expectedVersion') is distinct from 'number'
      or (p_command ->> 'expectedVersion') !~ '^[1-9][0-9]{0,15}$' then
      return jsonb_build_object('ok', false, 'code', 'invalid_command');
    end if;
    v_patient_id := (p_command ->> 'patientId')::uuid;
    v_version := (p_command ->> 'expectedVersion')::bigint;
    if v_patient_id is null or v_version > 9007199254740991 then
      return jsonb_build_object('ok', false, 'code', 'invalid_command');
    end if;
    if (v_kind = 'update' and (not (p_command ? 'patient')
      or p_command - array['kind', 'patientId', 'expectedVersion', 'patient'] <> '{}'::jsonb))
      or (v_kind = 'set_archived' and (jsonb_typeof(p_command -> 'archived') is distinct from 'boolean'
      or p_command - array['kind', 'patientId', 'expectedVersion', 'archived'] <> '{}'::jsonb))
      or (v_kind in ('link_request', 'unlink_request') and (not (p_command ? 'requestId')
      or p_command - array['kind', 'patientId', 'expectedVersion', 'requestId'] <> '{}'::jsonb)) then
      return jsonb_build_object('ok', false, 'code', 'invalid_command');
    end if;
  end if;
  if v_kind = 'set_archived' and v_staff.role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;

  if v_kind in ('create', 'update') then
    v_fields := p_command -> 'patient';
    if jsonb_typeof(v_fields) is distinct from 'object'
      or not (v_fields ?& array['name', 'dateOfBirth', 'phone', 'email'])
      or v_fields - array['name', 'dateOfBirth', 'phone', 'email'] <> '{}'::jsonb
      or jsonb_typeof(v_fields -> 'name') is distinct from 'string'
      or jsonb_typeof(v_fields -> 'dateOfBirth') not in ('string', 'null')
      or jsonb_typeof(v_fields -> 'phone') not in ('string', 'null')
      or jsonb_typeof(v_fields -> 'email') not in ('string', 'null')
      or ((v_fields ->> 'dateOfBirth') is not null and (v_fields ->> 'dateOfBirth') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
      return jsonb_build_object('ok', false, 'code', 'invalid_command');
    end if;
    v_birth_date := (v_fields ->> 'dateOfBirth')::date;
    if char_length(v_fields ->> 'name') not between 1 and 120
      or (v_fields ->> 'name') <> btrim(v_fields ->> 'name')
      or (v_birth_date is not null and (v_birth_date < date '0001-01-01'
        or v_birth_date > (now() at time zone 'America/New_York')::date))
      or ((v_fields ->> 'phone') is not null and (
        (v_fields ->> 'phone') <> btrim(v_fields ->> 'phone')
        or char_length(v_fields ->> 'phone') not between 1 and 32
        or char_length(regexp_replace(v_fields ->> 'phone', '[^0-9]', '', 'g')) < 10))
      or ((v_fields ->> 'email') is not null and (
        (v_fields ->> 'email') <> btrim(v_fields ->> 'email')
        or char_length(v_fields ->> 'email') not between 3 and 254
        or (v_fields ->> 'email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')) then
      return jsonb_build_object('ok', false, 'code', 'invalid_command');
    end if;
  end if;

  -- Request before patient is the shared lock order for both linking operations.
  v_request_id := (p_command ->> 'requestId')::uuid;
  if v_kind in ('link_request', 'unlink_request') and v_request_id is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_command');
  end if;
  if v_request_id is not null then
    perform 1 from public.requests where id = v_request_id for update;
    if not found then return jsonb_build_object('ok', false, 'code', 'request_not_found'); end if;
    select patient_id into v_linked_patient from public.patient_request_links where request_id = v_request_id;
    if v_kind = 'unlink_request' then
      if v_linked_patient is distinct from v_patient_id then
        return jsonb_build_object('ok', false, 'code', 'request_link_conflict');
      end if;
    elsif v_linked_patient is not null then
      return jsonb_build_object('ok', false, 'code', 'request_link_conflict');
    end if;
  end if;

  if v_kind <> 'create' then
    select * into v_patient from public.patients where id = v_patient_id for update;
    if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
    if v_patient.version <> v_version then
      return jsonb_build_object('ok', false, 'code', 'stale_version', 'currentVersion', v_patient.version);
    end if;
    if v_patient.archived_at is not null and v_kind in ('update', 'link_request') then
      return jsonb_build_object('ok', false, 'code', 'patient_archived');
    end if;
    v_before := to_jsonb(v_patient) - 'search_text';
  end if;
  v_now := clock_timestamp();

  if v_kind = 'create' then
    insert into public.patients(name, date_of_birth, phone, email, created_by, updated_by, created_at, updated_at)
    values (v_fields ->> 'name', (v_fields ->> 'dateOfBirth')::date, v_fields ->> 'phone',
      v_fields ->> 'email', p_actor_id, p_actor_id, v_now, v_now) returning * into v_patient;
    v_patient_id := v_patient.id;
  elsif v_kind = 'update' then
    update public.patients set name = v_fields ->> 'name', date_of_birth = (v_fields ->> 'dateOfBirth')::date,
      phone = v_fields ->> 'phone', email = v_fields ->> 'email', version = version + 1,
      updated_at = v_now, updated_by = p_actor_id where id = v_patient_id returning * into v_patient;
  else
    if v_kind = 'set_archived' then
      v_archived := (p_command ->> 'archived')::boolean;
      if v_archived = (v_patient.archived_at is not null) then
        return jsonb_build_object('ok', false, 'code', 'unchanged');
      end if;
    end if;
    update public.patients set version = version + 1, updated_at = v_now, updated_by = p_actor_id,
      archived_at = case when v_kind = 'set_archived' then case when v_archived then v_now else null end
        else archived_at end where id = v_patient_id returning * into v_patient;
  end if;

  if v_request_id is not null then
    if v_kind = 'unlink_request' then
      delete from public.patient_request_links where request_id = v_request_id;
    else
      insert into public.patient_request_links(request_id, patient_id, linked_at, linked_by)
      values (v_request_id, v_patient_id, v_now, p_actor_id);
    end if;
  end if;

  insert into public.patient_revisions(patient_id, version, command, before_record, after_record,
    request_id, actor_id, actor_email, occurred_at)
  values (v_patient_id, v_patient.version, v_kind, v_before, to_jsonb(v_patient) - 'search_text',
    v_request_id, p_actor_id, v_staff.email, v_now);
  insert into public.audit_log(actor_email, action, entity, entity_id, source, correlation_id, detail, at)
  values (v_staff.email, 'patient.' || v_kind, 'patients', v_patient_id,
    'staff', p_idempotency_key,
    jsonb_build_object('version', v_patient.version, 'request_id', v_request_id), v_now);
  v_result := jsonb_build_object('ok', true, 'patientId', v_patient_id, 'version', v_patient.version);
  insert into public.patient_command_receipts(idempotency_key, patient_id, actor_id, fingerprint, result, created_at)
  values (p_idempotency_key, v_patient_id, p_actor_id, p_fingerprint, v_result, v_now);
  return v_result;
exception
  when invalid_text_representation or datetime_field_overflow or invalid_datetime_format
    or numeric_value_out_of_range then
    return jsonb_build_object('ok', false, 'code', 'invalid_command');
end;
$$;
revoke execute on function public.portal_execute_patient_command(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) from public, anon, authenticated;
grant execute on function public.portal_execute_patient_command(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) to service_role;

create function public.portal_search_patients(
  p_actor_id uuid,
  p_query text default '',
  p_archived boolean default false,
  p_limit integer default 50,
  p_after_name text default null,
  p_after_id uuid default null
) returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_pattern text;
  v_result jsonb;
begin
  if not exists (select 1 from public.staff_profiles where user_id = p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok', false, 'code', 'unauthorized');
  end if;
  if p_query is null or char_length(p_query) > 254 or p_limit is null or p_limit not between 1 and 100
    or p_archived is null or ((p_after_name is null) <> (p_after_id is null))
    or (p_after_name is not null and char_length(p_after_name) not between 1 and 120) then
    return jsonb_build_object('ok', false, 'code', 'invalid_command');
  end if;
  v_pattern := '%' || replace(replace(replace(lower(btrim(p_query)), E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  with matching as not materialized (
    select p.id, p.name, p.date_of_birth, p.phone, p.email, p.archived_at, p.version,
      p.created_at, p.updated_at from public.patients p
    where (p.archived_at is not null) = p_archived and p.search_text like v_pattern escape E'\\'
  ), page as (
    select * from matching where p_after_id is null or (lower(name), id) > (lower(p_after_name), p_after_id)
    order by lower(name), id limit p_limit + 1
  ), visible as (
    select * from page order by lower(name), id limit p_limit
  )
  select jsonb_build_object('ok', true, 'total', (select count(*) from matching),
    'patients', coalesce((select jsonb_agg(to_jsonb(v) order by lower(v.name), v.id) from visible v), '[]'::jsonb),
    'next', case when (select count(*) from page) > p_limit then
      (select jsonb_build_object('name', name, 'id', id) from visible order by lower(name) desc, id desc limit 1)
      else null end) into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_search_patients(p_actor_id uuid, p_query text, p_archived boolean, p_limit integer, p_after_name text, p_after_id uuid) from public, anon, authenticated;
grant execute on function public.portal_search_patients(p_actor_id uuid, p_query text, p_archived boolean, p_limit integer, p_after_name text, p_after_id uuid) to service_role;

-- The patient read gains the appointments the record's Visits tab lists: every one that was not
-- cancelled, latest first, up to a hundred.
create or replace function public.portal_read_patient(
  p_actor_id uuid,
  p_patient_id uuid,
  p_history_before bigint default null,
  p_links_after uuid default null
) returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_patient public.patients%rowtype;
  v_result jsonb;
begin
  if not exists (select 1 from public.staff_profiles where user_id = p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok', false, 'code', 'unauthorized');
  end if;
  if p_patient_id is null or (p_history_before is not null and p_history_before < 1) then
    return jsonb_build_object('ok', false, 'code', 'invalid_command');
  end if;
  select * into v_patient from public.patients where id = p_patient_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  with history_page as (
    select * from public.patient_revisions where patient_id = p_patient_id
      and (p_history_before is null or version < p_history_before)
    order by version desc limit 51
  ), history_visible as (
    select * from history_page order by version desc limit 50
  ), links_page as (
    select l.*, r.created_at as request_created_at, r.status as request_status
    from public.patient_request_links l join public.requests r on r.id = l.request_id
    where l.patient_id = p_patient_id and (p_links_after is null or l.request_id > p_links_after)
    order by l.request_id limit 51
  ), links_visible as (
    select * from links_page order by request_id limit 50
  ), visits as (
    select a.id, a.starts_at, a.ends_at, a.status, a.version, a.source_request_id,
      a.provider_id, pr.name as provider_name, a.location_id, lo.name as location_name,
      a.appointment_type_id, ty.name as appointment_type_name
    from public.appointments a
    join public.scheduling_providers pr on pr.id = a.provider_id
    join public.scheduling_locations lo on lo.id = a.location_id
    join public.appointment_types ty on ty.id = a.appointment_type_id
    where a.patient_id = p_patient_id and a.status <> 'cancelled'
    order by a.starts_at desc, a.id limit 100
  )
  select jsonb_build_object('ok', true, 'patient', to_jsonb(v_patient) - 'search_text',
    'history', jsonb_build_object(
      'items', coalesce((select jsonb_agg(to_jsonb(h) order by h.version desc) from history_visible h), '[]'::jsonb),
      'total', (select count(*) from public.patient_revisions where patient_id = p_patient_id),
      'nextVersion', case when (select count(*) from history_page) > 50 then
        (select min(version) from history_visible) else null end),
    'requests', jsonb_build_object(
      'items', coalesce((select jsonb_agg(to_jsonb(l) order by l.request_id) from links_visible l), '[]'::jsonb),
      'total', (select count(*) from public.patient_request_links where patient_id = p_patient_id),
      'nextRequestId', case when (select count(*) from links_page) > 50 then
        (select request_id from links_visible order by request_id desc limit 1) else null end),
    'appointments', jsonb_build_object(
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'startsAt', v.starts_at,
        'endsAt', v.ends_at, 'status', v.status, 'version', v.version, 'sourceRequestId', v.source_request_id,
        'providerId', v.provider_id, 'providerName', v.provider_name, 'locationId', v.location_id,
        'locationName', v.location_name, 'appointmentTypeId', v.appointment_type_id,
        'appointmentTypeName', v.appointment_type_name) order by v.starts_at desc, v.id) from visits v), '[]'::jsonb),
      'total', (select count(*) from public.appointments where patient_id = p_patient_id and status <> 'cancelled')))
  into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_read_patient(p_actor_id uuid, p_patient_id uuid, p_history_before bigint, p_links_after uuid) from public, anon, authenticated;
grant execute on function public.portal_read_patient(p_actor_id uuid, p_patient_id uuid, p_history_before bigint, p_links_after uuid) to service_role;

create function public.portal_execute_billing_command(
  p_actor_id uuid,p_idempotency_key uuid,p_fingerprint text,p_command jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_staff public.staff_profiles%rowtype;
  v_account public.patient_billing_accounts%rowtype;
  v_receipt public.patient_billing_receipts%rowtype;
  v_source public.patient_billing_entries%rowtype;
  v_patient_id uuid;
  v_appointment_id uuid;
  v_source_id uuid;
  v_kind text;
  v_description text;
  v_method text;
  v_reference text;
  v_date date;
  v_amount bigint;
  v_delta bigint;
  v_balance numeric;
  v_refunded numeric;
  v_expected bigint;
  v_entry_id uuid;
  v_now timestamptz;
  v_result jsonb;
begin
  select * into v_staff from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null for share;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$'
    or jsonb_typeof(p_command) is distinct from 'object' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wgi:billing:receipt:'||p_idempotency_key::text,0));
  select * into v_receipt from public.patient_billing_receipts where idempotency_key=p_idempotency_key;
  if found then
    if v_receipt.actor_id<>p_actor_id or v_receipt.fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','idempotency_conflict');
    end if;
    -- Permission changes also apply to privileged commands being retried.
    if v_staff.role<>'admin' and exists(select 1 from public.patient_billing_entries
      where id=v_receipt.entry_id and kind in ('refund','adjustment','reversal')) then
      return jsonb_build_object('ok',false,'code','forbidden');
    end if;
    return v_receipt.result;
  end if;
  v_kind:=p_command->>'kind';
  if v_kind is null or v_kind not in ('charge','payment','refund','adjustment','reverse')
    or not (p_command ?& array['kind','patientId','expectedVersion','description'])
    or jsonb_typeof(p_command->'patientId') is distinct from 'string'
    or jsonb_typeof(p_command->'expectedVersion') is distinct from 'number'
    or jsonb_typeof(p_command->'description') is distinct from 'string' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if v_kind in ('refund','adjustment','reverse') and v_staff.role<>'admin' then
    return jsonb_build_object('ok',false,'code','forbidden');
  end if;
  v_patient_id:=(p_command->>'patientId')::uuid;
  v_expected:=(p_command->>'expectedVersion')::bigint;
  v_description:=p_command->>'description';
  if v_expected not between 0 and 9007199254740991 or char_length(v_description) not between 1 and 500
    or v_description<>btrim(v_description) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if v_kind='reverse' then
    if not (p_command ? 'entryId') or jsonb_typeof(p_command->'entryId') is distinct from 'string'
      or p_command-array['kind','patientId','expectedVersion','description','entryId']<>'{}'::jsonb then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_source_id:=(p_command->>'entryId')::uuid;
  elsif v_kind='refund' then
    if not (p_command ?& array['paymentId','amountCents','externalReference'])
      or jsonb_typeof(p_command->'paymentId') is distinct from 'string'
      or jsonb_typeof(p_command->'amountCents') is distinct from 'number'
      or jsonb_typeof(p_command->'externalReference') not in ('string','null')
      or p_command-array['kind','patientId','expectedVersion','description','paymentId','amountCents','externalReference']<>'{}'::jsonb then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_source_id:=(p_command->>'paymentId')::uuid;
    v_amount:=(p_command->>'amountCents')::bigint;
    v_reference:=p_command->>'externalReference';
  else
    if not (p_command ?& array['appointmentId','amountCents','externalReference'])
      or jsonb_typeof(p_command->'appointmentId') not in ('string','null')
      or jsonb_typeof(p_command->'amountCents') is distinct from 'number'
      or jsonb_typeof(p_command->'externalReference') not in ('string','null') then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_appointment_id:=(p_command->>'appointmentId')::uuid;
    v_amount:=(p_command->>'amountCents')::bigint;
    v_reference:=p_command->>'externalReference';
    if v_kind='charge' then
      if not (p_command ? 'serviceDate') or jsonb_typeof(p_command->'serviceDate') is distinct from 'string'
        or (p_command->>'serviceDate')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or p_command-array['kind','patientId','expectedVersion','description','appointmentId','amountCents','externalReference','serviceDate']<>'{}'::jsonb then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_date:=(p_command->>'serviceDate')::date;
      if v_date<date '0001-01-01' then return jsonb_build_object('ok',false,'code','invalid_command'); end if;
    elsif v_kind='payment' then
      if not (p_command ? 'method') or jsonb_typeof(p_command->'method') is distinct from 'string'
        or p_command->>'method' not in ('cash','check','card','transfer','external','other')
        or p_command-array['kind','patientId','expectedVersion','description','appointmentId','amountCents','externalReference','method']<>'{}'::jsonb then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_method:=p_command->>'method';
    elsif p_command-array['kind','patientId','expectedVersion','description','appointmentId','amountCents','externalReference']<>'{}'::jsonb then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
  end if;
  if (v_kind<>'reverse' and (v_amount=0 or abs(v_amount::numeric)>9007199254740991
      or (v_kind<>'adjustment' and v_amount<0)))
    or (v_reference is not null and (v_reference<>btrim(v_reference) or char_length(v_reference) not between 1 and 120)) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  -- Billing has its own version. An archived patient's existing balance can still be settled.
  perform 1 from public.patients where id=v_patient_id for key share;
  if not found then return jsonb_build_object('ok',false,'code','patient_not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended('wgi:billing:patient:'||v_patient_id::text,0));
  select * into v_account from public.patient_billing_accounts where patient_id=v_patient_id for update;
  if (case when found then v_account.version else 0 end)<>v_expected then
    return jsonb_build_object('ok',false,'code','stale_version','currentVersion',coalesce(v_account.version,0));
  end if;
  if v_appointment_id is not null then
    perform 1 from public.appointments where id=v_appointment_id and patient_id=v_patient_id for key share;
    if not found then return jsonb_build_object('ok',false,'code','appointment_patient_mismatch'); end if;
  end if;
  if v_source_id is not null then
    select * into v_source from public.patient_billing_entries where id=v_source_id and patient_id=v_patient_id;
    if not found then return jsonb_build_object('ok',false,'code','entry_not_found'); end if;
    if exists(select 1 from public.patient_billing_entries where source_entry_id=v_source_id and kind='reversal') then
      return jsonb_build_object('ok',false,'code','entry_reversed');
    end if;
    v_appointment_id:=v_source.appointment_id;
    if v_kind='refund' then
      if v_source.kind<>'payment' then return jsonb_build_object('ok',false,'code','invalid_command'); end if;
      select coalesce(sum(e.amount_cents),0) into v_refunded from public.patient_billing_entries e
        where e.source_entry_id=v_source_id and e.kind='refund' and not exists(
          select 1 from public.patient_billing_entries r where r.kind='reversal' and r.source_entry_id=e.id);
      if v_amount>-v_source.amount_cents-v_refunded then
        return jsonb_build_object('ok',false,'code','refund_exceeds_payment');
      end if;
      v_method:=v_source.payment_method;
    else
      if v_source.kind='reversal' then return jsonb_build_object('ok',false,'code','invalid_command'); end if;
      if v_source.kind='payment' and exists(select 1 from public.patient_billing_entries e
        where e.source_entry_id=v_source_id and e.kind='refund' and not exists(
          select 1 from public.patient_billing_entries r where r.kind='reversal' and r.source_entry_id=e.id)) then
        return jsonb_build_object('ok',false,'code','payment_has_refunds');
      end if;
      v_amount:=-v_source.amount_cents;
    end if;
  end if;
  v_delta:=case when v_kind='payment' then -v_amount else v_amount end;
  v_balance:=coalesce(v_account.balance_cents,0)::numeric+v_delta;
  if abs(v_balance)>9007199254740991 or v_expected=9007199254740991 then
    return jsonb_build_object('ok',false,'code','amount_out_of_range');
  end if;
  v_now:=clock_timestamp();
  insert into public.patient_billing_accounts(patient_id,balance_cents,version,created_at,updated_at)
    values(v_patient_id,v_balance::bigint,1,v_now,v_now)
    on conflict(patient_id) do update set balance_cents=excluded.balance_cents,
      version=patient_billing_accounts.version+1,updated_at=excluded.updated_at;
  insert into public.patient_billing_entries(patient_id,appointment_id,kind,amount_cents,resulting_balance_cents,
    version,description,service_date,payment_method,external_reference,source_entry_id,actor_id,actor_email,occurred_at)
    values(v_patient_id,v_appointment_id,case when v_kind='reverse' then 'reversal' else v_kind end,
      v_delta,v_balance::bigint,v_expected+1,v_description,v_date,v_method,v_reference,v_source_id,p_actor_id,v_staff.email,v_now)
    returning id into v_entry_id;
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
    values(v_staff.email,'billing.'||v_kind,'patient_billing',v_patient_id,'staff',p_idempotency_key,
      jsonb_build_object('entry_id',v_entry_id,'version',v_expected+1),v_now);
  v_result:=jsonb_build_object('ok',true,'patientId',v_patient_id,'entryId',v_entry_id,'version',v_expected+1);
  insert into public.patient_billing_receipts(idempotency_key,patient_id,entry_id,actor_id,fingerprint,result,created_at)
    values(p_idempotency_key,v_patient_id,v_entry_id,p_actor_id,p_fingerprint,v_result,v_now);
  return v_result;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
  return jsonb_build_object('ok',false,'code','invalid_command');
end;
$$;
revoke execute on function public.portal_execute_billing_command(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) from public, anon, authenticated;
grant execute on function public.portal_execute_billing_command(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) to service_role;

create function public.portal_read_patient_billing(p_actor_id uuid,p_patient_id uuid,p_before_version bigint default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_account public.patient_billing_accounts%rowtype; v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_patient_id is null or (p_before_version is not null and p_before_version not between 1 and 9007199254740991) then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if not exists(select 1 from public.patients where id=p_patient_id) then
    return jsonb_build_object('ok',false,'code','patient_not_found');
  end if;
  select * into v_account from public.patient_billing_accounts where patient_id=p_patient_id;
  with page as (
    select e.*,(select r.id from public.patient_billing_entries r where r.source_entry_id=e.id and r.kind='reversal') reversed_by
      from public.patient_billing_entries e where e.patient_id=p_patient_id
      and (p_before_version is null or e.version<p_before_version) order by e.version desc limit 101
  ), visible as (select * from page order by version desc limit 100)
  select jsonb_build_object('ok',true,'patientId',p_patient_id,'currency','USD',
    'balanceCents',coalesce(v_account.balance_cents,0),'version',coalesce(v_account.version,0),
    'entries',jsonb_build_object('total',(select count(*) from public.patient_billing_entries where patient_id=p_patient_id),
      'items',coalesce((select jsonb_agg(to_jsonb(v) order by version desc) from visible v),'[]'::jsonb),
      'nextVersion',case when (select count(*) from page)>100 then (select min(version) from visible) else null end)) into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_read_patient_billing(p_actor_id uuid, p_patient_id uuid, p_before_version bigint) from public, anon, authenticated;
grant execute on function public.portal_read_patient_billing(p_actor_id uuid, p_patient_id uuid, p_before_version bigint) to service_role;

create function public.portal_execute_clinical_command(
  p_actor_id uuid,p_idempotency_key uuid,p_fingerprint text,p_command jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_staff public.staff_profiles%rowtype;
  v_signer public.clinical_signers%rowtype;
  v_receipt public.clinical_command_receipts%rowtype;
  v_current public.patient_clinical_records%rowtype;
  v_parent public.patient_clinical_records%rowtype;
  v_record public.patient_clinical_records%rowtype;
  v_kind text; v_id uuid; v_patient_id uuid; v_appointment_id uuid; v_user_id uuid;
  v_expected bigint; v_enabled boolean; v_can_sign boolean; v_before jsonb; v_content jsonb;
  v_record_kind text; v_title text; v_date date; v_text text; v_source text; v_reference text; v_sha256 text;
  v_reason text; v_now timestamptz; v_result jsonb; v_constraint text;
begin
  select * into v_staff from public.staff_profiles
    where user_id=p_actor_id and active and onboarded_at is not null for share;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$'
    or jsonb_typeof(p_command) is distinct from 'object' then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wgi:clinical:receipt:'||p_idempotency_key::text,0));
  select * into v_receipt from public.clinical_command_receipts where idempotency_key=p_idempotency_key;
  if found then
    if v_receipt.actor_id<>p_actor_id or v_receipt.fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','idempotency_conflict');
    end if;
    if v_receipt.command='set_signer' and v_staff.role<>'admin' then
      return jsonb_build_object('ok',false,'code','forbidden');
    end if;
    if v_receipt.command='sign' then
      select enabled into v_can_sign from public.clinical_signers where user_id=p_actor_id for share;
      if not coalesce(v_can_sign,false) then return jsonb_build_object('ok',false,'code','signing_not_enabled'); end if;
    end if;
    if v_receipt.command='enter_in_error' and v_staff.role<>'admin' then
      select * into v_record from public.patient_clinical_records where id=v_receipt.record_id;
      if v_record.signed_at is not null then
        select enabled into v_can_sign from public.clinical_signers where user_id=p_actor_id for share;
      end if;
      if v_record.author_id<>p_actor_id or (v_record.signed_at is not null and not coalesce(v_can_sign,false)) then
        return jsonb_build_object('ok',false,'code','forbidden');
      end if;
    end if;
    return v_receipt.result;
  end if;
  v_kind:=p_command->>'kind';
  if v_kind is null or v_kind not in ('set_signer','create','update_draft','sign','amend','enter_in_error') then
    return jsonb_build_object('ok',false,'code','invalid_command');
  end if;
  if v_kind='set_signer' then
    if v_staff.role<>'admin' then return jsonb_build_object('ok',false,'code','forbidden'); end if;
    if not (p_command ?& array['userId','expectedVersion','enabled'])
      or p_command-array['kind','userId','expectedVersion','enabled']<>'{}'::jsonb
      or jsonb_typeof(p_command->'userId') is distinct from 'string'
      or jsonb_typeof(p_command->'expectedVersion') is distinct from 'number'
      or jsonb_typeof(p_command->'enabled') is distinct from 'boolean' then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_user_id:=(p_command->>'userId')::uuid;v_expected:=(p_command->>'expectedVersion')::bigint;
    v_enabled:=(p_command->>'enabled')::boolean;
    if v_expected not between 0 and 9007199254740990 then return jsonb_build_object('ok',false,'code','invalid_command'); end if;
    perform 1 from public.staff_profiles where user_id=v_user_id
      and (not v_enabled or (active and onboarded_at is not null)) for share;
    if not found then return jsonb_build_object('ok',false,'code','staff_unavailable'); end if;
    perform pg_advisory_xact_lock(hashtextextended('wgi:clinical:signer:'||v_user_id::text,0));
    select * into v_signer from public.clinical_signers where user_id=v_user_id for update;
    if coalesce(v_signer.version,0)<>v_expected then
      return jsonb_build_object('ok',false,'code','stale_version','currentVersion',coalesce(v_signer.version,0));
    end if;
    v_now:=clock_timestamp();
    insert into public.clinical_signers(user_id,enabled,version,configured_by,configured_at)
      values(v_user_id,v_enabled,1,p_actor_id,v_now) on conflict(user_id) do update
        set enabled=excluded.enabled,version=clinical_signers.version+1,configured_by=p_actor_id,configured_at=v_now
      returning * into v_signer;
    insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
      values(v_staff.email,'clinical.signer_permission_changed','clinical_signers',v_user_id,'staff',p_idempotency_key,
        jsonb_build_object('enabled',v_enabled,'version',v_signer.version),v_now);
    v_result:=jsonb_build_object('ok',true,'entity','signer','id',v_user_id,'version',v_signer.version);
    insert into public.clinical_command_receipts(idempotency_key,signer_user_id,actor_id,fingerprint,command,result,created_at)
      values(p_idempotency_key,v_user_id,p_actor_id,p_fingerprint,v_kind,v_result,v_now);
    return v_result;
  end if;
  if v_kind='create' then
    if not (p_command ?& array['patientId','appointmentId','content'])
      or p_command-array['kind','patientId','appointmentId','content']<>'{}'::jsonb
      or jsonb_typeof(p_command->'patientId') is distinct from 'string'
      or jsonb_typeof(p_command->'appointmentId') not in ('string','null') then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_patient_id:=(p_command->>'patientId')::uuid;
    v_appointment_id:=(p_command->>'appointmentId')::uuid;
    perform 1 from public.patients where id=v_patient_id for key share;
    if not found then return jsonb_build_object('ok',false,'code','patient_not_found'); end if;
    if v_appointment_id is not null then
      perform 1 from public.appointments where id=v_appointment_id and patient_id=v_patient_id for key share;
      if not found then return jsonb_build_object('ok',false,'code','appointment_patient_mismatch'); end if;
    end if;
  else
    if not (p_command ?& array['recordId','expectedVersion'])
      or jsonb_typeof(p_command->'recordId') is distinct from 'string'
      or jsonb_typeof(p_command->'expectedVersion') is distinct from 'number'
      or (v_kind in ('update_draft','amend') and (not (p_command ? 'content')
        or p_command-array['kind','recordId','expectedVersion','content']<>'{}'::jsonb))
      or (v_kind='sign' and p_command-array['kind','recordId','expectedVersion']<>'{}'::jsonb)
      or (v_kind='enter_in_error' and (not (p_command ? 'reason')
        or jsonb_typeof(p_command->'reason') is distinct from 'string'
        or p_command-array['kind','recordId','expectedVersion','reason']<>'{}'::jsonb)) then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_id:=(p_command->>'recordId')::uuid;v_expected:=(p_command->>'expectedVersion')::bigint;
    if v_expected not between 1 and 9007199254740990 then return jsonb_build_object('ok',false,'code','invalid_command'); end if;
    if v_kind='sign' or (v_kind='enter_in_error' and v_staff.role<>'admin') then
      select enabled into v_can_sign from public.clinical_signers where user_id=p_actor_id for share;
    end if;
    -- The immutable amendment parent is locked before its child, including signing and corrections.
    select * into v_current from public.patient_clinical_records where id=v_id;
    if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
    if v_current.amends_id is not null then
      select * into v_parent from public.patient_clinical_records where id=v_current.amends_id for share;
    end if;
    select * into v_current from public.patient_clinical_records where id=v_id for update;
    if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
    if v_current.version<>v_expected then
      return jsonb_build_object('ok',false,'code','stale_version','currentVersion',v_current.version);
    end if;
    v_patient_id:=v_current.patient_id;v_appointment_id:=v_current.appointment_id;
    if v_kind='amend' then
      if v_current.status<>'signed' then return jsonb_build_object('ok',false,'code','record_not_signed'); end if;
      if exists(select 1 from public.patient_clinical_records where amends_id=v_id and status<>'entered_in_error') then
        return jsonb_build_object('ok',false,'code','amendment_exists');
      end if;
    elsif v_kind in ('sign','update_draft') then
      if v_current.author_id<>p_actor_id then return jsonb_build_object('ok',false,'code','not_record_author'); end if;
      if v_current.status<>'draft' then return jsonb_build_object('ok',false,'code','record_not_draft'); end if;
      if v_kind='sign' then
        if not coalesce(v_can_sign,false) then return jsonb_build_object('ok',false,'code','signing_not_enabled'); end if;
        if v_current.record_kind='note' and v_current.note_text!~'[^[:space:]]' then
          return jsonb_build_object('ok',false,'code','empty_note');
        end if;
        if v_current.amends_id is not null and (v_parent.status<>'signed' or v_parent.version<>v_current.amends_version) then
          return jsonb_build_object('ok',false,'code','amendment_source_changed');
        end if;
      end if;
    else
      if v_current.status='entered_in_error' then return jsonb_build_object('ok',false,'code','already_entered_in_error'); end if;
      if v_staff.role<>'admin' and (v_current.author_id<>p_actor_id
        or (v_current.status='signed' and not coalesce(v_can_sign,false))) then
        return jsonb_build_object('ok',false,'code','forbidden');
      end if;
      v_reason:=p_command->>'reason';
      if v_reason<>btrim(v_reason) or char_length(v_reason) not between 1 and 500 then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
    end if;
  end if;
  if v_kind in ('create','update_draft','amend') then
    v_content:=p_command->'content';
    if jsonb_typeof(v_content) is distinct from 'object'
      or not (v_content ?& array['kind','title','serviceDate'])
      or jsonb_typeof(v_content->'kind') is distinct from 'string'
      or jsonb_typeof(v_content->'title') is distinct from 'string'
      or jsonb_typeof(v_content->'serviceDate') not in ('string','null') then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    v_record_kind:=v_content->>'kind';v_title:=v_content->>'title';
    if v_title<>btrim(v_title) or char_length(v_title) not between 1 and 120
      or v_record_kind not in ('note','document_reference')
      or (v_kind<>'create' and v_record_kind<>v_current.record_kind) then
      return jsonb_build_object('ok',false,'code','invalid_command');
    end if;
    if (v_content->>'serviceDate') is not null then
      if v_content->>'serviceDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_date:=(v_content->>'serviceDate')::date;
      if v_date<date '0001-01-01' or not isfinite(v_date) then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
    end if;
    if v_record_kind='note' then
      if v_content-array['kind','title','serviceDate','noteText']<>'{}'::jsonb
        or jsonb_typeof(v_content->'noteText') is distinct from 'string' then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_text:=v_content->>'noteText';
      if char_length(v_text)>20000 then return jsonb_build_object('ok',false,'code','invalid_command'); end if;
    else
      if not (v_content ?& array['documentSource','documentReference','documentSha256'])
        or v_content-array['kind','title','serviceDate','documentSource','documentReference','documentSha256']<>'{}'::jsonb
        or jsonb_typeof(v_content->'documentSource') is distinct from 'string'
        or jsonb_typeof(v_content->'documentReference') is distinct from 'string'
        or jsonb_typeof(v_content->'documentSha256') not in ('string','null') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
      v_source:=v_content->>'documentSource';v_reference:=v_content->>'documentReference';v_sha256:=v_content->>'documentSha256';
      if v_source<>btrim(v_source) or char_length(v_source) not between 1 and 120
        or v_reference<>btrim(v_reference) or char_length(v_reference) not between 1 and 200
        or (v_sha256 is not null and v_sha256!~'^[a-f0-9]{64}$') then
        return jsonb_build_object('ok',false,'code','invalid_command');
      end if;
    end if;
  end if;
  v_now:=clock_timestamp();
  if v_kind in ('create','amend') then
    v_record.id:=gen_random_uuid();v_record.patient_id:=v_patient_id;v_record.appointment_id:=v_appointment_id;
    v_record.version:=1;v_record.status:='draft';v_record.author_id:=p_actor_id;v_record.author_email:=v_staff.email;
    v_record.created_at:=v_now;
    if v_kind='amend' then v_record.amends_id:=v_current.id;v_record.amends_version:=v_current.version;end if;
  else
    v_record:=v_current;v_before:=to_jsonb(v_current);v_record.version:=v_current.version+1;
  end if;
  v_record.updated_at:=v_now;v_record.updated_by:=p_actor_id;
  if v_kind in ('create','update_draft','amend') then
    v_record.record_kind:=v_record_kind;v_record.title:=v_title;v_record.service_date:=v_date;
    v_record.note_text:=v_text;v_record.document_source:=v_source;
    v_record.document_reference:=v_reference;v_record.document_sha256:=v_sha256;
  elsif v_kind='sign' then
    v_record.status:='signed';v_record.signed_by:=p_actor_id;v_record.signed_by_email:=v_staff.email;v_record.signed_at:=v_now;
  else
    v_record.status:='entered_in_error';v_record.error_reason:=v_reason;
  end if;
  if v_kind in ('create','amend') then
    insert into public.patient_clinical_records select (v_record).*;
  else
    update public.patient_clinical_records set title=v_record.title,service_date=v_record.service_date,
      note_text=v_record.note_text,document_source=v_record.document_source,document_reference=v_record.document_reference,
      document_sha256=v_record.document_sha256,status=v_record.status,version=v_record.version,signed_by=v_record.signed_by,
      signed_by_email=v_record.signed_by_email,signed_at=v_record.signed_at,error_reason=v_record.error_reason,
      updated_at=v_now,updated_by=p_actor_id where id=v_record.id;
  end if;
  insert into public.patient_clinical_revisions(record_id,version,command,before_record,after_record,actor_id,actor_email,occurred_at)
    values(v_record.id,v_record.version,v_kind,v_before,to_jsonb(v_record),p_actor_id,v_staff.email,v_now);
  insert into public.audit_log(actor_email,action,entity,entity_id,source,correlation_id,detail,at)
    values(v_staff.email,'clinical.'||v_kind,'patient_clinical_records',v_record.id,'staff',p_idempotency_key,
      jsonb_build_object('version',v_record.version,'status',v_record.status,'amends_id',v_record.amends_id),v_now);
  v_result:=jsonb_build_object('ok',true,'entity','record','id',v_record.id,'patientId',v_patient_id,'version',v_record.version);
  insert into public.clinical_command_receipts(idempotency_key,record_id,actor_id,fingerprint,command,result,created_at)
    values(p_idempotency_key,v_record.id,p_actor_id,p_fingerprint,v_kind,v_result,v_now);
  return v_result;
exception
  when unique_violation then
    get stacked diagnostics v_constraint=constraint_name;
    if v_constraint='patient_clinical_records_one_amendment_idx' then
      return jsonb_build_object('ok',false,'code','amendment_exists');
    end if;
    raise;
  when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
    return jsonb_build_object('ok',false,'code','invalid_command');
end;
$$;
revoke execute on function public.portal_execute_clinical_command(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) from public, anon, authenticated;
grant execute on function public.portal_execute_clinical_command(p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb) to service_role;

create function public.portal_list_patient_clinical_records(
  p_actor_id uuid,p_patient_id uuid,p_query text default '',p_status text default null,
  p_record_kind text default null,p_limit integer default 50,
  p_after_created_at timestamptz default null,p_after_id uuid default null
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_patient_id is null or p_query is null or p_query<>btrim(p_query) or char_length(p_query)>120
    or (p_status is not null and p_status not in ('draft','signed','entered_in_error'))
    or (p_record_kind is not null and p_record_kind not in ('note','document_reference'))
    or p_limit is null or p_limit not between 1 and 100
    or (p_after_created_at is null)<>(p_after_id is null)
    or (p_after_created_at is not null and not isfinite(p_after_created_at)) then
    return jsonb_build_object('ok',false,'code','invalid_query');
  end if;
  if not exists(select 1 from public.patients where id=p_patient_id) then
    return jsonb_build_object('ok',false,'code','patient_not_found');
  end if;
  with matching as materialized (
    select r.id,r.patient_id,r.appointment_id,r.record_kind,r.title,r.service_date,r.status,
      r.amends_id,r.amends_version,r.version,r.author_id,r.author_email,r.signed_by,r.signed_by_email,r.signed_at,
      r.created_at,r.updated_at,r.updated_by from public.patient_clinical_records r
      where r.patient_id=p_patient_id and (p_status is null or r.status=p_status)
        and (p_record_kind is null or r.record_kind=p_record_kind)
        and (p_query='' or strpos(lower(r.title),lower(p_query))>0)
  ), remaining as (
    select * from matching where p_after_created_at is null or created_at<p_after_created_at
      or (created_at=p_after_created_at and id>p_after_id)
  ), page as materialized (select * from remaining order by created_at desc,id limit p_limit)
  select jsonb_build_object('ok',true,'patientId',p_patient_id,'canSign',exists(
      select 1 from public.clinical_signers where user_id=p_actor_id and enabled),
    'total',(select count(*) from matching),
    'records',coalesce((select jsonb_agg(to_jsonb(p) order by created_at desc,id) from page p),'[]'::jsonb),
    'next',case when (select count(*) from remaining)>p_limit then
      (select jsonb_build_object('createdAt',created_at,'id',id) from page order by created_at,id desc limit 1)
      else null end) into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_list_patient_clinical_records(p_actor_id uuid, p_patient_id uuid, p_query text, p_status text, p_record_kind text, p_limit integer, p_after_created_at timestamp with time zone, p_after_id uuid) from public, anon, authenticated;
grant execute on function public.portal_list_patient_clinical_records(p_actor_id uuid, p_patient_id uuid, p_query text, p_status text, p_record_kind text, p_limit integer, p_after_created_at timestamp with time zone, p_after_id uuid) to service_role;

create function public.portal_read_clinical_record(p_actor_id uuid,p_record_id uuid,p_before_version bigint default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_record public.patient_clinical_records%rowtype;v_result jsonb;
begin
  if not exists(select 1 from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok',false,'code','unauthorized');
  end if;
  if p_record_id is null or (p_before_version is not null and p_before_version not between 1 and 9007199254740991) then
    return jsonb_build_object('ok',false,'code','invalid_query');
  end if;
  select * into v_record from public.patient_clinical_records where id=p_record_id;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  with page as materialized (
    select * from public.patient_clinical_revisions where record_id=p_record_id
      and (p_before_version is null or version<p_before_version) order by version desc limit 20
  )
  select jsonb_build_object('ok',true,'record',to_jsonb(v_record),'canSign',exists(
      select 1 from public.clinical_signers where user_id=p_actor_id and enabled),
    'history',jsonb_build_object('total',(select count(*) from public.patient_clinical_revisions where record_id=p_record_id),
      'items',coalesce((select jsonb_agg(to_jsonb(p) order by version desc) from page p),'[]'::jsonb),
      'nextVersion',case when exists(select 1 from public.patient_clinical_revisions
        where record_id=p_record_id and version<(select min(version) from page)) then (select min(version) from page) else null end)) into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_read_clinical_record(p_actor_id uuid, p_record_id uuid, p_before_version bigint) from public, anon, authenticated;
grant execute on function public.portal_read_clinical_record(p_actor_id uuid, p_record_id uuid, p_before_version bigint) to service_role;

create function public.portal_list_clinical_signers(p_actor_id uuid,p_after_user_id uuid default null,p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_role text;v_result jsonb;
begin
  select role into v_role from public.staff_profiles where user_id=p_actor_id and active and onboarded_at is not null;
  if not found then return jsonb_build_object('ok',false,'code','unauthorized'); end if;
  if v_role<>'admin' then return jsonb_build_object('ok',false,'code','forbidden'); end if;
  if p_limit is null or p_limit not between 1 and 100 then
    return jsonb_build_object('ok',false,'code','invalid_query');
  end if;
  with remaining as materialized (
    select p.user_id,p.email,p.display_name,p.role,p.active,p.onboarded_at,
      coalesce(s.enabled,false) enabled,coalesce(s.version,0) version,s.configured_by,s.configured_at
    from public.staff_profiles p left join public.clinical_signers s on s.user_id=p.user_id
    where p_after_user_id is null or p.user_id>p_after_user_id
  ), page as materialized(select * from remaining order by user_id limit p_limit)
  select jsonb_build_object('ok',true,'total',(select count(*) from public.staff_profiles),
    'signers',coalesce((select jsonb_agg(to_jsonb(p) order by user_id) from page p),'[]'::jsonb),
    'nextUserId',case when (select count(*) from remaining)>p_limit then (select user_id from page order by user_id desc limit 1) else null end) into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_list_clinical_signers(p_actor_id uuid, p_after_user_id uuid, p_limit integer) from public, anon, authenticated;
grant execute on function public.portal_list_clinical_signers(p_actor_id uuid, p_after_user_id uuid, p_limit integer) to service_role;

create function public.portal_request_worklist_rows(
  p_query text, p_location text, p_received_from timestamptz, p_received_to timestamptz,
  p_now timestamptz
) returns table(
  id uuid,name text,phone text,location text,preferred_time text,locale text,status text,
  created_at timestamptz,follow_up_at timestamptz,legacy_review_required boolean,version bigint,
  last_activity_at timestamptz,last_activity_by text,bucket text,bucket_order integer,
  ascending_time timestamptz,descending_time timestamptz,patient_id uuid
) language sql stable security invoker set search_path='' as $$
  with clock as (
    select (p_now at time zone 'America/New_York')::date today
  ), boundary as (
    select today, ((today-case extract(isodow from today)::int
      when 1 then 3 when 7 then 2 else 1 end)+time '08:00')
      at time zone 'America/New_York' previous_morning from clock
  ), candidates as (
    select r.id,r.name,r.phone,r.location,r.preferred_time,r.locale,
      case when r.status='booked' then 'scheduled' else r.status end status,
      r.created_at,r.follow_up_at,r.legacy_review_required,r.version,
      activity.at last_activity_at,actor.actor_email last_activity_by,
      case
        when r.status='new' then 0
        when r.status='contacted' and r.follow_up_at is not null
          and (r.follow_up_at at time zone 'America/New_York')::date<=b.today then 1
        when r.status='contacted' and r.follow_up_at is null
          and coalesce(activity.at,r.created_at)<b.previous_morning then 2
        when r.status='contacted' then 3
        when r.status in ('booked','scheduled') then 4
        else 5 end bucket_order,
      link.patient_id
    from public.requests r cross join boundary b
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
    where (p_query='' or strpos(lower(r.name),lower(p_query))>0
      or strpos(lower(r.phone),lower(p_query))>0 or strpos(lower(coalesce(r.email,'')),lower(p_query))>0)
      and (p_location is null or r.location=p_location)
      and (p_received_from is null or r.created_at>=p_received_from)
      and (p_received_to is null or r.created_at<p_received_to)
  )
  select c.id,c.name,c.phone,c.location,c.preferred_time,c.locale,c.status,c.created_at,
    c.follow_up_at,c.legacy_review_required,c.version,c.last_activity_at,c.last_activity_by,
    (array['new','follow_up','stale','upcoming','scheduled','closed'])[c.bucket_order+1],c.bucket_order,
    case c.bucket_order when 0 then c.created_at when 1 then c.follow_up_at
      when 2 then coalesce(c.last_activity_at,c.created_at) when 3 then c.follow_up_at end,
    case when c.bucket_order>=3 then c.created_at end,
    c.patient_id
  from candidates c;
$$;
revoke execute on function public.portal_request_worklist_rows(p_query text, p_location text, p_received_from timestamp with time zone, p_received_to timestamp with time zone, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.portal_request_worklist_rows(p_query text, p_location text, p_received_from timestamp with time zone, p_received_to timestamp with time zone, p_now timestamp with time zone) to service_role;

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
revoke execute on function public.portal_read_request_worklist(p_actor_id uuid, p_filter jsonb) from public, anon, authenticated;
grant execute on function public.portal_read_request_worklist(p_actor_id uuid, p_filter jsonb) to service_role;

-- The search; only the shortest phone query changes.
create or replace function public.portal_find_people(
  p_actor_id uuid,
  p_query text,
  p_limit integer default 20
) returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_query text;
  v_tokens text[];
  v_patterns text[];
  v_lead text;
  v_digits text;
  v_patient_ids uuid[];
  v_request_ids uuid[];
  v_today date := (statement_timestamp() at time zone 'America/New_York')::date;
  v_now timestamptz := statement_timestamp();
  v_anyone boolean;
  v_result jsonb;
begin
  if not exists (select 1 from public.staff_profiles where user_id = p_actor_id and active and onboarded_at is not null) then
    return jsonb_build_object('ok', false, 'code', 'unauthorized');
  end if;
  if p_query is null or char_length(p_query) > 254 or p_limit is null or p_limit not between 1 and 50 then
    return jsonb_build_object('ok', false, 'code', 'invalid_command');
  end if;
  v_anyone := exists (select 1 from public.patients where archived_at is null)
    or exists (select 1 from public.requests where status <> 'closed');
  v_query := btrim(p_query);
  if v_query ~ '[[:alpha:]]' then
    -- A name: every word of the query starts a word of the name, in any order.
    -- The query keys the same way the names do.
    select coalesce(array_agg(token), '{}') into v_tokens
    from regexp_split_to_table(btrim(public.portal_name_key(v_query)), ' ') as token
    where token <> '';
  else
    -- A phone number: its digits, with the country code dropped when it was typed as one ("+1",
    -- "1 (813)", or eleven digits). A bare leading 1 stays, since it can be part of the number.
    v_digits := regexp_replace(v_query, '[^0-9]', '', 'g');
    if v_query ~ '^(\+1|1[^0-9])' or (char_length(v_digits) = 11 and left(v_digits, 1) = '1') then
      v_digits := substr(v_digits, 2);
    end if;
  end if;
  if char_length(v_query) < 2 or (v_tokens is null and char_length(coalesce(v_digits, '')) < 2)
    or (v_tokens is not null and cardinality(v_tokens) = 0) then
    return jsonb_build_object('ok', true, 'anyone', v_anyone, 'total', 0, 'people', '[]'::jsonb);
  end if;

  -- Matching runs first, one indexed LIKE per query kind, so the status work below only sees the
  -- people found. The longest word leads, since it narrows the trigram index the most.
  if v_tokens is not null then
    select array_agg('% ' || t || '%' order by char_length(t) desc, t) into v_patterns from unnest(v_tokens) t;
    v_lead := v_patterns[1];
    select coalesce(array_agg(p.id), '{}') into v_patient_ids from public.patients p
    where p.archived_at is null and public.portal_name_key(p.name) like v_lead
      and public.portal_name_key(p.name) like all (v_patterns);
    select coalesce(array_agg(r.id), '{}') into v_request_ids from public.requests r
    where r.status <> 'closed' and public.portal_name_key(r.name) like v_lead
      and public.portal_name_key(r.name) like all (v_patterns)
      and not exists (select 1 from public.patient_request_links l where l.request_id = r.id);
  else
    select coalesce(array_agg(p.id), '{}') into v_patient_ids from public.patients p
    where p.archived_at is null and p.search_text like '%' || v_digits || '%'
      and regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%';
    select coalesce(array_agg(r.id), '{}') into v_request_ids from public.requests r
    where r.status <> 'closed' and regexp_replace(r.phone, '[^0-9]', '', 'g') like '%' || v_digits || '%'
      and not exists (select 1 from public.patient_request_links l where l.request_id = r.id);
  end if;

  with patient_matches as (
    select p.id, p.name, p.phone from public.patients p where p.id = any (v_patient_ids)
  ), request_matches as (
    select r.id, r.name, r.phone, r.status, r.follow_up_at, r.appointment_at from public.requests r
    where r.id = any (v_request_ids)
  ), patient_people as (
    select m.id, m.name, m.phone, today.id as today_id, upcoming.id as next_id, open_request.request_id,
      case when today.id is not null then 0 when upcoming.id is not null then 1
        when open_request.request_id is not null then 2 else 3 end as bucket,
      case
        when today.id is not null then jsonb_build_object('kind', 'appointment', 'when', 'today',
          'appointmentId', today.id, 'startsAt', today.starts_at, 'status', today.status,
          'providerName', today.provider_name, 'locationName', today.location_name)
        when upcoming.id is not null then jsonb_build_object('kind', 'appointment', 'when', 'next',
          'appointmentId', upcoming.id, 'startsAt', upcoming.starts_at, 'status', upcoming.status,
          'providerName', upcoming.provider_name, 'locationName', upcoming.location_name)
        when open_request.request_id is not null then jsonb_build_object('kind', 'request',
          'requestId', open_request.request_id, 'requestStatus', open_request.status,
          'followUpAt', open_request.follow_up_at, 'appointmentAt', open_request.appointment_at)
        else jsonb_build_object('kind', 'none', 'lastVisitAt', (
          select max(a.starts_at) from public.appointments a
          where a.patient_id = m.id and a.status in ('checked_in', 'completed') and a.starts_at < v_now))
      end as status
    from patient_matches m
    left join lateral (
      -- Today's visit; one still to come or in the room leads one already finished.
      select a.id, a.starts_at, a.status, pr.name as provider_name, lo.name as location_name
      from public.appointments a
      join public.scheduling_providers pr on pr.id = a.provider_id
      join public.scheduling_locations lo on lo.id = a.location_id
      where a.patient_id = m.id and a.status <> 'cancelled'
        and a.starts_at >= (v_today::timestamp at time zone 'America/New_York')
        and a.starts_at < ((v_today + 1)::timestamp at time zone 'America/New_York')
      order by a.status in ('completed', 'no_show'), a.starts_at, a.id limit 1
    ) today on true
    left join lateral (
      select a.id, a.starts_at, a.status, pr.name as provider_name, lo.name as location_name
      from public.appointments a
      join public.scheduling_providers pr on pr.id = a.provider_id
      join public.scheduling_locations lo on lo.id = a.location_id
      where today.id is null and a.patient_id = m.id and a.status = 'scheduled' and a.starts_at >= v_now
      order by a.starts_at, a.id limit 1
    ) upcoming on true
    left join lateral (
      select l.request_id, r.status, r.follow_up_at, r.appointment_at
      from public.patient_request_links l join public.requests r on r.id = l.request_id
      where today.id is null and upcoming.id is null and l.patient_id = m.id
        and r.status in ('new', 'contacted')
      order by r.created_at desc, r.id limit 1
    ) open_request on true
  ), request_people as (
    select m.id, m.name, m.phone,
      case
        when m.status = 'booked' and (m.appointment_at at time zone 'America/New_York')::date = v_today then 0
        when m.status = 'booked' and m.appointment_at >= v_now then 1
        when m.status in ('new', 'contacted') then 2 else 3 end as bucket,
      jsonb_build_object('kind', 'request', 'requestId', m.id, 'requestStatus', m.status,
        'followUpAt', m.follow_up_at, 'appointmentAt', m.appointment_at) as status
    from request_matches m
  ), people as (
    select 'patient' as kind, id, name, phone, bucket, status from patient_people
    union all
    select 'request', id, name, phone, bucket, status from request_people
  )
  select jsonb_build_object('ok', true, 'anyone', v_anyone, 'total', (select count(*) from people),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object('kind', v.kind, 'id', v.id, 'name', v.name, 'phone', v.phone,
        'status', v.status) order by v.bucket, lower(v.name), v.id)
      from (select * from people order by bucket, lower(name), id limit p_limit) v), '[]'::jsonb))
  into v_result;
  return v_result;
end;
$$;
revoke execute on function public.portal_find_people(p_actor_id uuid, p_query text, p_limit integer) from public, anon, authenticated;
grant execute on function public.portal_find_people(p_actor_id uuid, p_query text, p_limit integer) to service_role;

-- The stream itself; only the tour dismissal joins the audit actions it shows.
create or replace function public.portal_activity_rows(
  p_viewer_email text,
  p_admin boolean,
  p_categories text[],
  p_appointment_actions text[],
  p_provider_id uuid,
  p_from timestamptz,
  p_until timestamptz,
  p_hits jsonb,
  p_full integer,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table (
  source text,
  id uuid,
  occurred_at timestamptz,
  category text,
  appointment_action text,
  actor_email text,
  action text,
  patient_id uuid,
  request_id uuid,
  provider_id uuid,
  prior_provider_id uuid,
  location_id uuid,
  appointment_type_id uuid,
  subject_staff_id uuid,
  recipient_id uuid
)
language sql stable set search_path = ''
as $$
  select u.source, u.id, u.occurred_at, u.category, u.appointment_action, u.actor_email, u.action,
    u.patient_id, u.request_id, u.provider_id, u.prior_provider_id,
    u.location_id, u.appointment_type_id, u.subject_staff_id, u.recipient_id
  from (
    (
      select f.* from (
        select 'audit'::text as source, a.id, a.at as occurred_at, a.actor_email, a.action,
          case
            when a.action = 'auth.sign_in' then 'sign_ins'
            when a.action in ('request.create', 'request.status_change', 'request.close',
              'request.call_outcome', 'request.note', 'request.authorized_delete',
              'request.retention_delete', 'request.retention_hold', 'requests.print_new')
              then 'requests'
            when a.action = 'request.workflow_command' and a.detail ->> 'command' in (
              'record_contact_attempt', 'confirm_booking_handoff', 'close_request', 'reopen_request',
              'set_call_again', 'undo_latest_transition', 'classify_legacy_closure') then 'requests'
            when a.action in ('requests.export', 'recipients.add',
              'recipients.remove', 'recipients.toggle', 'recipients.label_update', 'staff.invite',
              'staff.onboard', 'staff.deactivate', 'staff.role', 'staff.password_reset',
              'staff.tour_restart', 'staff.tour_dismiss', 'staff.tour_complete', 'maintainers.invite',
              'maintainers.cancel', 'maintainers.revoke') then 'settings'
            else 'technical'
          end as category,
          null::text as appointment_action,
          (select l.patient_id from public.patient_request_links l
            where a.entity = 'requests' and l.request_id = a.entity_id) as patient_id,
          case when a.entity = 'requests' then a.entity_id end as request_id,
          null::uuid as provider_id, null::uuid as prior_provider_id, null::uuid as location_id,
          null::uuid as appointment_type_id,
          case when a.entity = 'staff_profiles' then a.entity_id end as subject_staff_id,
          case when a.action like 'recipients.%' then a.entity_id end as recipient_id
        from public.audit_log a
        where a.action in (
          'auth.sign_in', 'request.create', 'request.status_change', 'request.close',
          'request.call_outcome', 'request.note', 'request.authorized_delete', 'request.retention_delete',
          'request.retention_hold', 'request.workflow_command', 'requests.export', 'requests.print_new',
          'recipients.add', 'recipients.remove', 'recipients.toggle', 'recipients.label_update',
          'staff.invite', 'staff.onboard', 'staff.deactivate', 'staff.role', 'staff.password_reset',
          'staff.tour_restart', 'staff.tour_dismiss', 'staff.tour_complete', 'maintainers.invite',
          'maintainers.cancel', 'maintainers.revoke')
          and a.at >= p_from and a.at < p_until
          and (a.at, a.id) < (p_before_at, p_before_id)
      ) f (source, id, occurred_at, actor_email, action, category, appointment_action, patient_id,
        request_id, provider_id, prior_provider_id, location_id, appointment_type_id, subject_staff_id,
        recipient_id)
      where f.category <> 'technical'
        and (p_admin or f.category in ('appointments', 'requests', 'schedule')
          or (f.category = 'sign_ins' and lower(f.actor_email) = lower(p_viewer_email)))
        and (p_categories is null or f.category = any (p_categories))
        and (p_appointment_actions is null or f.category <> 'appointments'
          or f.appointment_action = any (p_appointment_actions))
        and (p_provider_id is null or f.provider_id = p_provider_id
          or f.prior_provider_id = p_provider_id)
        and (p_hits is null or (coalesce((p_hits ->> lower(f.actor_email))::integer, 0)
          | coalesce((p_hits ->> f.patient_id::text)::integer, 0)
          | coalesce((p_hits ->> f.request_id::text)::integer, 0)
          | coalesce((p_hits ->> f.provider_id::text)::integer, 0)
          | coalesce((p_hits ->> f.prior_provider_id::text)::integer, 0)
          | coalesce((p_hits ->> f.location_id::text)::integer, 0)
          | coalesce((p_hits ->> f.appointment_type_id::text)::integer, 0)
          | coalesce((p_hits ->> f.subject_staff_id::text)::integer, 0)
          | coalesce((p_hits ->> f.recipient_id::text)::integer, 0)
          | coalesce((p_hits ->> ('c:' || f.category))::integer, 0)
          | coalesce((p_hits ->> ('a:' || f.appointment_action))::integer, 0)
          | coalesce((p_hits ->> ('x:' || f.action))::integer, 0)) = p_full)
      order by f.occurred_at desc, f.id desc
      limit p_limit
    )
    union all
    (
      select f.* from (
        select 'scheduling'::text, c.id, c.occurred_at, c.actor_email, c.command,
          case
            when c.entity <> 'appointment' then 'schedule'
            when coalesce(k.command, c.command) in ('book', 'reschedule', 'cancel', 'check_in',
              'complete', 'no_show') then 'appointments'
            else 'technical'
          end,
          case coalesce(k.command, c.command) when 'book' then 'booked' when 'reschedule' then 'moved'
            when 'cancel' then 'cancelled' when 'check_in' then 'checked_in' when 'no_show' then 'no_show'
            when 'complete' then 'completed' end,
          (coalesce(c.after_record, c.before_record) ->> 'patient_id')::uuid,
          c.request_id,
          coalesce(c.provider_id, (coalesce(c.after_record, c.before_record) ->> 'provider_id')::uuid),
          nullif((c.before_record ->> 'provider_id')::uuid, (c.after_record ->> 'provider_id')::uuid),
          coalesce(c.location_id, (coalesce(c.after_record, c.before_record) ->> 'location_id')::uuid),
          coalesce(c.appointment_type_id,
            (coalesce(c.after_record, c.before_record) ->> 'appointment_type_id')::uuid),
          null::uuid, null::uuid
        from public.scheduling_changes c
        left join public.scheduling_changes k on k.id = c.compensates_change_id and c.command = 'undo'
        where c.occurred_at >= p_from and c.occurred_at < p_until
          and (c.occurred_at, c.id) < (p_before_at, p_before_id)
      ) f (source, id, occurred_at, actor_email, action, category, appointment_action, patient_id,
        request_id, provider_id, prior_provider_id, location_id, appointment_type_id, subject_staff_id,
        recipient_id)
      where f.category <> 'technical'
        and (p_admin or f.category in ('appointments', 'requests', 'schedule')
          or (f.category = 'sign_ins' and lower(f.actor_email) = lower(p_viewer_email)))
        and (p_categories is null or f.category = any (p_categories))
        and (p_appointment_actions is null or f.category <> 'appointments'
          or f.appointment_action = any (p_appointment_actions))
        and (p_provider_id is null or f.provider_id = p_provider_id
          or f.prior_provider_id = p_provider_id)
        and (p_hits is null or (coalesce((p_hits ->> lower(f.actor_email))::integer, 0)
          | coalesce((p_hits ->> f.patient_id::text)::integer, 0)
          | coalesce((p_hits ->> f.request_id::text)::integer, 0)
          | coalesce((p_hits ->> f.provider_id::text)::integer, 0)
          | coalesce((p_hits ->> f.prior_provider_id::text)::integer, 0)
          | coalesce((p_hits ->> f.location_id::text)::integer, 0)
          | coalesce((p_hits ->> f.appointment_type_id::text)::integer, 0)
          | coalesce((p_hits ->> f.subject_staff_id::text)::integer, 0)
          | coalesce((p_hits ->> f.recipient_id::text)::integer, 0)
          | coalesce((p_hits ->> ('c:' || f.category))::integer, 0)
          | coalesce((p_hits ->> ('a:' || f.appointment_action))::integer, 0)
          | coalesce((p_hits ->> ('x:' || f.action))::integer, 0)) = p_full)
      order by f.occurred_at desc, f.id desc
      limit p_limit
    )
    union all
    (
      select f.* from (
        select 'patient'::text, r.id, r.occurred_at, r.actor_email, r.command, 'requests'::text,
          null::text, r.patient_id, r.request_id, null::uuid, null::uuid, null::uuid, null::uuid,
          null::uuid, null::uuid
        from public.patient_revisions r
        where r.occurred_at >= p_from and r.occurred_at < p_until
          and (r.occurred_at, r.id) < (p_before_at, p_before_id)
      ) f (source, id, occurred_at, actor_email, action, category, appointment_action, patient_id,
        request_id, provider_id, prior_provider_id, location_id, appointment_type_id, subject_staff_id,
        recipient_id)
      where f.category <> 'technical'
        and (p_admin or f.category in ('appointments', 'requests', 'schedule')
          or (f.category = 'sign_ins' and lower(f.actor_email) = lower(p_viewer_email)))
        and (p_categories is null or f.category = any (p_categories))
        and (p_appointment_actions is null or f.category <> 'appointments'
          or f.appointment_action = any (p_appointment_actions))
        and (p_provider_id is null or f.provider_id = p_provider_id
          or f.prior_provider_id = p_provider_id)
        and (p_hits is null or (coalesce((p_hits ->> lower(f.actor_email))::integer, 0)
          | coalesce((p_hits ->> f.patient_id::text)::integer, 0)
          | coalesce((p_hits ->> f.request_id::text)::integer, 0)
          | coalesce((p_hits ->> f.provider_id::text)::integer, 0)
          | coalesce((p_hits ->> f.prior_provider_id::text)::integer, 0)
          | coalesce((p_hits ->> f.location_id::text)::integer, 0)
          | coalesce((p_hits ->> f.appointment_type_id::text)::integer, 0)
          | coalesce((p_hits ->> f.subject_staff_id::text)::integer, 0)
          | coalesce((p_hits ->> f.recipient_id::text)::integer, 0)
          | coalesce((p_hits ->> ('c:' || f.category))::integer, 0)
          | coalesce((p_hits ->> ('a:' || f.appointment_action))::integer, 0)
          | coalesce((p_hits ->> ('x:' || f.action))::integer, 0)) = p_full)
      order by f.occurred_at desc, f.id desc
      limit p_limit
    )
  ) u
  order by u.occurred_at desc, u.id desc
  limit p_limit
$$;
revoke execute on function public.portal_activity_rows(p_viewer_email text, p_admin boolean, p_categories text[], p_appointment_actions text[], p_provider_id uuid, p_from timestamp with time zone, p_until timestamp with time zone, p_hits jsonb, p_full integer, p_before_at timestamp with time zone, p_before_id uuid, p_limit integer) from public, anon, authenticated;
grant execute on function public.portal_activity_rows(p_viewer_email text, p_admin boolean, p_categories text[], p_appointment_actions text[], p_provider_id uuid, p_from timestamp with time zone, p_until timestamp with time zone, p_hits jsonb, p_full integer, p_before_at timestamp with time zone, p_before_id uuid, p_limit integer) to service_role;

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
revoke execute on function public.portal_read_activity(p_actor_id uuid, p_categories text[], p_appointment_actions text[], p_provider_id uuid, p_from date, p_to date, p_query text, p_before_at timestamp with time zone, p_before_id uuid, p_limit integer) from public, anon, authenticated;
grant execute on function public.portal_read_activity(p_actor_id uuid, p_categories text[], p_appointment_actions text[], p_provider_id uuid, p_from date, p_to date, p_query text, p_before_at timestamp with time zone, p_before_id uuid, p_limit integer) to service_role;
