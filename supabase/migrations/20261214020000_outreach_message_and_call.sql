-- Leads → Outreach (Gabriel, Dec 14 2026): "cuando hablamos a un lead podremos enviarle un mensaje Y hacer una llamada".
-- One lead of a session can now be saved with BOTH a WhatsApp message and a call (result `sent_call`): two contacts in
-- the lead's history, one per channel. Nothing existing is changed or removed: one more allowed value, one more column,
-- and the functions / view that read them.

alter table public.outreach_session_leads drop constraint outreach_session_leads_result_check;
alter table public.outreach_session_leads
  add constraint outreach_session_leads_result_check
  check (result in ('pending', 'sent', 'call', 'sent_call', 'skipped', 'no_whatsapp'));

-- the second history entry of a record: the call, when the record is message + call
alter table public.outreach_session_leads
  add column event_id2 uuid references public.lead_events (id) on delete set null;

-- Counts per session: a message + call record counts as one message AND one call.
create or replace view public.outreach_session_stats with (security_invoker = true) as
  select sl.session_id,
         count(*)::int                                              as total,
         count(*) filter (where sl.result <> 'pending')::int        as done,
         count(*) filter (where sl.result in ('sent', 'sent_call'))::int as sent,
         count(*) filter (where sl.result in ('call', 'sent_call'))::int as calls,
         count(*) filter (where sl.result = 'skipped')::int         as skipped,
         count(*) filter (where sl.result = 'no_whatsapp')::int     as no_whatsapp,
         count(*) filter (where sl.is_hot)::int                     as hot,
         count(*) filter (where sl.status_set in ('follow_up', 'interested', 'qualified', 'sample_order', 'converted'))::int as positive,
         count(*) filter (where sl.status_set = 'not_interested')::int as not_interested
    from public.outreach_session_leads sl
   group by sl.session_id;

-- Puts a lead of the session back to "pending" and the lead as it was before (used by Undo and before re-recording).
create or replace function public.outreach_undo_item(p_item public.outreach_session_leads)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_item.result = 'pending' then
    return;
  end if;
  delete from public.lead_events where id in (p_item.event_id, p_item.event_id2);
  update public.leads l
     set outreach_status = p_item.prev_status,
         stage = coalesce(p_item.prev_stage, l.stage),
         lost_reason = case when coalesce(p_item.prev_stage, l.stage) = 'Lost' then coalesce(p_item.prev_lost_reason, l.lost_reason) end,
         whatsapp_status = coalesce(p_item.prev_whatsapp_status, l.whatsapp_status),
         last_contact_at = (select max(coalesce(e.occurred_at, e.created_at)) from public.lead_events e
                             where e.lead_id = l.id and e.kind = 'contact')
   where l.id = p_item.lead_id;
  update public.outreach_session_leads
     set result = 'pending', status_set = null, note = null, done_at = null, event_id = null, event_id2 = null
   where id = p_item.id;
end;
$$;
revoke execute on function public.outreach_undo_item(public.outreach_session_leads) from public, anon, authenticated;

-- Record what happened with one lead of the session.
--   sent / call  → a contact in the lead's history (and the status, when one is chosen)
--   sent_call    → two contacts: the WhatsApp message, then the call (the status and the note go with the call)
--   no_whatsapp  → the number is marked as not on WhatsApp (it leaves every queue)
--   skipped      → nothing is logged (a chosen status is still saved)
-- Saving a lead again (an edit) takes the earlier record back first; a message / a call that stays keeps its own time,
-- and a single contact corrected from one channel to the other keeps the time of the contact. Only a contact that is
-- really new (a call added to a saved message, a contact on a record that had none) is dated now.
create or replace function public.outreach_record(p_item uuid, p_result text, p_status public.lead_outreach_status default null, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.outreach_session_leads;
  v_s public.outreach_sessions;
  v_lead public.leads;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_event uuid;
  v_event2 uuid;
  v_msg_at timestamptz;  -- when the message of this record was sent, kept when the record is edited
  v_call_at timestamptz; -- the same for its call
begin
  if p_result not in ('sent', 'call', 'sent_call', 'skipped', 'no_whatsapp') then
    raise exception 'Unknown result.' using errcode = '22023';
  end if;
  select * into v_item from public.outreach_session_leads where id = p_item for update;
  if v_item.id is null then
    raise exception 'Lead not in a session.' using errcode = '42501';
  end if;
  v_s := public.outreach_session_guard(v_item.session_id, true);
  if v_item.result <> 'pending' then
    select max(coalesce(e.occurred_at, e.created_at)) filter (where e.channel = 'whatsapp'),
           max(coalesce(e.occurred_at, e.created_at)) filter (where e.channel = 'call')
      into v_msg_at, v_call_at
      from public.lead_events e
     where e.id in (v_item.event_id, v_item.event_id2) and e.kind = 'contact';
    perform public.outreach_undo_item(v_item);
  end if;
  if v_s.paused_at is not null then
    update public.outreach_sessions
       set paused_seconds = paused_seconds + greatest(0, extract(epoch from now() - paused_at))::int, paused_at = null
     where id = v_s.id;
  end if;

  select * into v_lead from public.leads where id = v_item.lead_id;
  update public.outreach_session_leads
     set prev_status = v_lead.outreach_status, prev_stage = v_lead.stage, prev_lost_reason = v_lead.lost_reason,
         prev_whatsapp_status = v_lead.whatsapp_status
   where id = v_item.id;

  if p_result = 'sent_call' then
    insert into public.lead_events (lead_id, kind, body, channel, outcome, occurred_at, session_id, user_id)
    values (v_item.lead_id, 'contact', 'WhatsApp broadcast sent', 'whatsapp', null, coalesce(v_msg_at, now()), v_s.id, (select auth.uid()))
    returning id into v_event;
    insert into public.lead_events (lead_id, kind, body, channel, outcome, occurred_at, session_id, user_id)
    values (v_item.lead_id, 'contact', 'Call made' || coalesce(' — ' || v_note, ''), 'call', p_status, coalesce(v_call_at, now()), v_s.id, (select auth.uid()))
    returning id into v_event2;
  elsif p_result in ('sent', 'call') then
    insert into public.lead_events (lead_id, kind, body, channel, outcome, occurred_at, session_id, user_id)
    values (v_item.lead_id, 'contact',
            case p_result when 'sent' then 'WhatsApp broadcast sent' else 'Call made' end || coalesce(' — ' || v_note, ''),
            case p_result when 'sent' then 'whatsapp' else 'call' end, p_status,
            -- its own earlier time; a record corrected from message to call (or back) keeps the time of that contact
            coalesce(case p_result when 'sent' then coalesce(v_msg_at, v_call_at) else coalesce(v_call_at, v_msg_at) end, now()),
            v_s.id, (select auth.uid()))
    returning id into v_event;
  else
    if p_result = 'no_whatsapp' then
      update public.leads set whatsapp_status = 'no' where id = v_item.lead_id;
    end if;
    if p_status is not null then
      update public.leads set outreach_status = p_status where id = v_item.lead_id;
    end if;
    if p_result = 'no_whatsapp' or v_note is not null then
      insert into public.lead_events (lead_id, kind, body, session_id, user_id)
      values (v_item.lead_id, 'note',
              case when p_result = 'no_whatsapp' then 'Not on WhatsApp' || coalesce(' — ' || v_note, '') else v_note end,
              v_s.id, (select auth.uid()))
      returning id into v_event;
    end if;
  end if;

  update public.outreach_session_leads
     set result = p_result, status_set = p_status, note = v_note, done_at = now(), event_id = v_event, event_id2 = v_event2
   where id = v_item.id;
end;
$$;

create or replace function public.outreach_session_data(p_session uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_s public.outreach_sessions;
begin
  select * into v_s from public.outreach_sessions where id = p_session;
  if v_s.id is null or not public.can_work_leads() or not (v_s.user_id = (select auth.uid()) or public.is_admin()) then
    return null;
  end if;
  return jsonb_build_object(
    'session', to_jsonb(v_s) || jsonb_build_object(
      'user_name', (select full_name from public.profiles where user_id = v_s.user_id),
      'now', now(), 'hours', public.outreach_hours()),
    'leads', coalesce((
      select jsonb_agg(jsonb_build_object(
               'item', sl.id, 'position', sl.position, 'is_hot', sl.is_hot, 'result', sl.result, 'status_set', sl.status_set,
               'note', sl.note, 'done_at', sl.done_at, 'event_id', sl.event_id, 'event_id2', sl.event_id2, 'prev_status', sl.prev_status,
               'lead_id', l.id, 'company', l.company, 'contact_name', l.contact_name, 'country', l.country,
               'region', public.lead_region(l.country, l.market, l.phone_e164), 'phone', l.phone_e164,
               'source', l.source, 'source_lists', l.source_lists, 'whatsapp_status', l.whatsapp_status,
               'status', l.outreach_status, 'stage', l.stage, 'last_contact_at', l.last_contact_at,
               'contacts', (select count(*) from public.lead_events e where e.lead_id = l.id and e.kind = 'contact'),
               'events', coalesce((
                 select jsonb_agg(x order by x.at desc)
                   from (select e.id, e.kind, e.body, e.channel, e.outcome, coalesce(e.occurred_at, e.created_at) as at,
                                (select full_name from public.profiles p where p.user_id = e.user_id) as by_name
                           from public.lead_events e
                          where e.lead_id = l.id and e.kind in ('contact', 'note')
                          order by coalesce(e.occurred_at, e.created_at) desc
                          limit 6) x), '[]'::jsonb)
             ) order by sl.position)
        from public.outreach_session_leads sl
        join public.leads l on l.id = sl.lead_id
       where sl.session_id = p_session), '[]'::jsonb));
end;
$$;
