-- Leads → Outreach work screen v2 (Gabriel, Dec 14 2026): a saved record can be opened again and edited (status, note,
-- message ↔ call) without leaving the work screen. Two functions are replaced; no table and no data is touched.
--
-- 1. outreach_record: saving a lead that was already saved used to log the contact again at "now". Editing it days later
--    (a paused session) would move the lead's last contact and its 72-hour rest. The contact now keeps the time at which
--    it really happened; only a record that was not a contact before (No contact → Call made) is dated now.
-- 2. outreach_session_data: also returns each record's history entry (event_id) and the status the lead had before the
--    record (prev_status), so the screen shows an edit exactly as the database will keep it.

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
  v_at timestamptz; -- when the contact of this record happened, kept when the record is edited
begin
  if p_result not in ('sent', 'call', 'skipped', 'no_whatsapp') then
    raise exception 'Unknown result.' using errcode = '22023';
  end if;
  select * into v_item from public.outreach_session_leads where id = p_item for update;
  if v_item.id is null then
    raise exception 'Lead not in a session.' using errcode = '42501';
  end if;
  v_s := public.outreach_session_guard(v_item.session_id, true);
  if v_item.result <> 'pending' then
    if v_item.event_id is not null then
      select coalesce(e.occurred_at, e.created_at) into v_at
        from public.lead_events e
       where e.id = v_item.event_id and e.kind = 'contact';
    end if;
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

  if p_result in ('sent', 'call') then
    insert into public.lead_events (lead_id, kind, body, channel, outcome, occurred_at, session_id, user_id)
    values (v_item.lead_id, 'contact',
            case p_result when 'sent' then 'WhatsApp broadcast sent' else 'Call made' end || coalesce(' — ' || v_note, ''),
            case p_result when 'sent' then 'whatsapp' else 'call' end, p_status, coalesce(v_at, now()), v_s.id, (select auth.uid()))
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
     set result = p_result, status_set = p_status, note = v_note, done_at = now(), event_id = v_event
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
               'note', sl.note, 'done_at', sl.done_at, 'event_id', sl.event_id, 'prev_status', sl.prev_status,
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
