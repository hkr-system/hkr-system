-- =============================================================================
-- Leads → Outreach (Gabriel, Dec 10 2026): work queues for one-by-one WhatsApp broadcasts and calls made from the
-- team's own WhatsApp (wa.me), with a contact history per lead, the lead status Gabriel defined and timed sessions.
-- Adds columns, tables and functions only; no existing data is changed or deleted (it only fills last_contact_at
-- from the contacts already logged).
-- =============================================================================

-- Gabriel's statuses (Dec 10 2026): Sin respuesta · Contactado y en seguimiento · Interesado · Calificado y en seguimiento ·
-- No calificado · Orden de muestra en proceso · Convertido · (No interesado → a list shown only on request).
-- null = not contacted yet.
create type public.lead_outreach_status as enum
  ('no_response', 'follow_up', 'interested', 'qualified', 'not_qualified', 'sample_order', 'converted', 'not_interested');

alter table public.leads
  add column outreach_status     public.lead_outreach_status,
  add column outreach_status_at  timestamptz,
  add column whatsapp_status     text not null default 'unknown' check (whatsapp_status in ('yes', 'business', 'no', 'unknown')),
  add column last_contact_at     timestamptz,
  add column source_lists        text;
create index leads_last_contact_idx on public.leads (last_contact_at nulls first);
create index leads_outreach_status_idx on public.leads (outreach_status);

-- A contact in the timeline now says how (channel), when it really happened (occurred_at: the imported history is older
-- than the row) and which status it left the lead in (outcome).
alter table public.lead_events
  add column channel      text check (channel in ('whatsapp', 'call', 'email', 'other')),
  add column outcome      public.lead_outreach_status,
  add column occurred_at  timestamptz,
  add column session_id   uuid;

-- Region of a work queue: the UK is worked apart from the rest of Europe (Gabriel's lists: EU, UK, LATAM, US).
create function public.lead_region(p_country text, p_market public.market, p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_country = 'GB' or (p_country is null and p_phone like '+44%') then 'UK'
    when p_market = 'EU' then 'EU'
    when p_market = 'US' then 'US'
    when p_market = 'LATAM' then 'LATAM'
    else 'ROW'
  end;
$$;

-- Hot lead = in conversation: it comes first in every queue once the follow-up hours have passed.
create function public.lead_is_hot(p_status public.lead_outreach_status, p_stage public.lead_stage)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_status is not null then p_status in ('follow_up', 'interested', 'qualified', 'sample_order')
    else p_stage in ('Replied', 'Qualified', 'Meeting', 'Sample/Proposal')
  end;
$$;

-- The status keeps the pipeline stage in step (one way), so the board, the dashboard and Brevo lists stay right:
-- no_response → Contacted · follow_up / interested → Replied · qualified → Qualified · sample_order → Sample/Proposal ·
-- converted → Won · not_qualified / not_interested → Lost (with that reason). A stage further along is never pulled back.
-- Named leads_a_… so it runs before leads_before_update (which stamps stage_changed_at).
create function public.leads_outreach_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_rank constant jsonb := '{"New":0,"Contacted":1,"Replied":2,"Qualified":3,"Meeting":4,"Sample/Proposal":5}';
  v_target public.lead_stage;
begin
  if tg_op = 'UPDATE' and new.outreach_status is not distinct from old.outreach_status then
    return new;
  end if;
  if new.outreach_status is null then
    new.outreach_status_at := null;
    return new;
  end if;
  new.outreach_status_at := now();

  if new.outreach_status in ('not_qualified', 'not_interested') then
    new.stage := 'Lost';
    new.lost_reason := case new.outreach_status when 'not_qualified' then 'Not qualified' else 'Not interested' end;
    return new;
  end if;
  if new.outreach_status = 'converted' then
    new.stage := 'Won';
    new.lost_reason := null;
    return new;
  end if;

  v_target := case new.outreach_status
    when 'no_response' then 'Contacted'
    when 'follow_up' then 'Replied'
    when 'interested' then 'Replied'
    when 'qualified' then 'Qualified'
    when 'sample_order' then 'Sample/Proposal'
  end;
  -- a closed lead that is worked again reopens at the status's stage
  if new.stage in ('Won', 'Lost') or (v_rank ->> new.stage::text)::int < (v_rank ->> v_target::text)::int then
    new.stage := v_target;
    new.lost_reason := null;
  end if;
  return new;
end;
$$;
revoke execute on function public.leads_outreach_sync() from public, anon, authenticated;
create trigger leads_a_outreach_sync
  before insert or update on public.leads
  for each row execute function public.leads_outreach_sync();

-- Every logged contact (Outreach, the lead page, the imported history) moves the lead's last contact and, when the
-- contact says so, its status. A first contact without a status = "No response" (or the status its stage already means).
create function public.lead_events_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz := coalesce(new.occurred_at, new.created_at, now());
begin
  if new.kind <> 'contact' then
    return new;
  end if;
  update public.leads l
     set last_contact_at = greatest(coalesce(l.last_contact_at, v_at), v_at),
         last_touch_at   = greatest(coalesce(l.last_touch_at, v_at), v_at),
         outreach_status = coalesce(
           new.outcome,
           l.outreach_status,
           case
             when l.stage in ('New', 'Contacted') then 'no_response'
             when l.stage = 'Replied' then 'follow_up'
             when l.stage in ('Qualified', 'Meeting') then 'qualified'
             when l.stage = 'Sample/Proposal' then 'sample_order'
           end::public.lead_outreach_status)
   where l.id = new.lead_id;
  return new;
end;
$$;
revoke execute on function public.lead_events_contact() from public, anon, authenticated;
create trigger lead_events_contact
  after insert on public.lead_events
  for each row execute function public.lead_events_contact();

-- Contacts logged before today count for the queues too.
update public.leads l
   set last_contact_at = c.last_at
  from (select lead_id, max(created_at) as last_at from public.lead_events where kind = 'contact' group by lead_id) c
 where c.lead_id = l.id;

-- -----------------------------------------------------------------------------
-- Work sessions
-- -----------------------------------------------------------------------------
create table public.outreach_sessions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (user_id) on delete cascade,
  region          text not null check (region in ('US', 'EU', 'UK', 'LATAM', 'ROW')),
  requested_size  integer not null check (requested_size between 1 and 500),
  include_hot     boolean not null default true,
  message         text,
  status          text not null default 'active' check (status in ('active', 'finished')),
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  paused_at       timestamptz,
  paused_seconds  integer not null default 0,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  updated_at      timestamptz not null default now()
);
create index outreach_sessions_user_idx on public.outreach_sessions (user_id, started_at desc);
create unique index outreach_sessions_one_active on public.outreach_sessions (user_id) where status = 'active';
select public.setup_table('public.outreach_sessions');

create table public.outreach_session_leads (
  id                    uuid primary key default gen_random_uuid(),
  session_id            uuid not null references public.outreach_sessions (id) on delete cascade,
  lead_id               uuid not null references public.leads (id) on delete cascade,
  position              integer not null,
  is_hot                boolean not null default false,
  result                text not null default 'pending' check (result in ('pending', 'sent', 'call', 'skipped', 'no_whatsapp')),
  status_set            public.lead_outreach_status,
  note                  text,
  done_at               timestamptz,
  event_id              uuid references public.lead_events (id) on delete set null,
  -- what the lead looked like before, so "Undo" puts it back
  prev_status           public.lead_outreach_status,
  prev_stage            public.lead_stage,
  prev_lost_reason      text,
  prev_whatsapp_status  text,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  updated_at            timestamptz not null default now(),
  unique (session_id, lead_id)
);
create index outreach_session_leads_lead_idx on public.outreach_session_leads (lead_id) where result = 'pending';
create index outreach_session_leads_session_idx on public.outreach_session_leads (session_id, position);
select public.setup_table('public.outreach_session_leads');

alter table public.lead_events
  add constraint lead_events_session_fk foreign key (session_id) references public.outreach_sessions (id) on delete set null;

-- Read: your own sessions (admin: everyone's). Every write goes through the functions below.
revoke all on public.outreach_sessions, public.outreach_session_leads from anon, authenticated;
grant select on public.outreach_sessions, public.outreach_session_leads to authenticated;
create policy outreach_sessions_read on public.outreach_sessions
  for select to authenticated
  using ((select public.can_work_leads()) and (user_id = (select auth.uid()) or (select public.is_admin())));
create policy outreach_session_leads_read on public.outreach_session_leads
  for select to authenticated
  using ((select public.can_work_leads()) and exists (
    select 1 from public.outreach_sessions s
     where s.id = session_id and (s.user_id = (select auth.uid()) or (select public.is_admin()))));

-- Counts per session for the history table (same visibility as the sessions).
create view public.outreach_session_stats with (security_invoker = true) as
  select sl.session_id,
         count(*)::int                                              as total,
         count(*) filter (where sl.result <> 'pending')::int        as done,
         count(*) filter (where sl.result = 'sent')::int            as sent,
         count(*) filter (where sl.result = 'call')::int            as calls,
         count(*) filter (where sl.result = 'skipped')::int         as skipped,
         count(*) filter (where sl.result = 'no_whatsapp')::int     as no_whatsapp,
         count(*) filter (where sl.is_hot)::int                     as hot,
         count(*) filter (where sl.status_set in ('follow_up', 'interested', 'qualified', 'sample_order', 'converted'))::int as positive,
         count(*) filter (where sl.status_set = 'not_interested')::int as not_interested
    from public.outreach_session_leads sl
   group by sl.session_id;
revoke all on public.outreach_session_stats from anon, authenticated;
grant select on public.outreach_session_stats to authenticated;

insert into public.settings (key, category, label, value, confidential, sort_order, description) values
  ('outreach_follow_up_hours', 'leads', 'Outreach: hours before a lead is contacted again', '72', false, 330,
   'A lead contacted less than this many hours ago never enters a work queue; hot leads come back first once they have passed. Counted from the exact moment of the contact (stored in UTC), so it is the same in every time zone.')
on conflict (key) do nothing;

create function public.outreach_hours()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(1, coalesce((select (value #>> '{}')::numeric::int from public.settings where key = 'outreach_follow_up_hours'), 72));
$$;
revoke execute on function public.outreach_hours() from public, anon;
grant execute on function public.outreach_hours() to authenticated;

-- Who may enter a queue right now. Never: no phone, not on WhatsApp, closed (Won / Lost / converted / not qualified /
-- not interested), disqualified, contacted less than the follow-up hours ago, or waiting in someone's open session.
create function public.outreach_candidates()
returns table (lead_id uuid, region text, is_hot boolean, last_contact_at timestamptz, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, public.lead_region(l.country, l.market, l.phone_e164), public.lead_is_hot(l.outreach_status, l.stage),
         l.last_contact_at, l.created_at
    from public.leads l
   where l.phone_e164 is not null
     and l.whatsapp_status <> 'no'
     and not l.disqualified
     and l.stage not in ('Won', 'Lost')
     and (l.outreach_status is null or l.outreach_status not in ('converted', 'not_qualified', 'not_interested'))
     and (l.last_contact_at is null or l.last_contact_at <= now() - make_interval(hours => public.outreach_hours()))
     and not exists (
       select 1 from public.outreach_session_leads sl
         join public.outreach_sessions s on s.id = sl.session_id
        where sl.lead_id = l.id and sl.result = 'pending'
          and s.status = 'active' and s.started_at > now() - interval '24 hours');
$$;
revoke execute on function public.outreach_candidates() from public, anon, authenticated;

-- The start screen: where each region stands.
create function public.outreach_overview()
returns table (region text, hot_due integer, cold_ready integer, never_contacted integer, waiting integer, oldest_contact timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_work_leads() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
  with c as (select * from public.outreach_candidates()),
       w as (
         select public.lead_region(l.country, l.market, l.phone_e164) as region, count(*)::int as n
           from public.leads l
          where l.phone_e164 is not null and l.whatsapp_status <> 'no' and not l.disqualified
            and l.stage not in ('Won', 'Lost')
            and (l.outreach_status is null or l.outreach_status not in ('converted', 'not_qualified', 'not_interested'))
            and l.last_contact_at > now() - make_interval(hours => public.outreach_hours())
          group by 1),
       r as (select unnest(array['US', 'EU', 'UK', 'LATAM', 'ROW']) as region)
  select r.region,
         (select count(*)::int from c where c.region = r.region and c.is_hot),
         (select count(*)::int from c where c.region = r.region and not c.is_hot),
         (select count(*)::int from c where c.region = r.region and not c.is_hot and c.last_contact_at is null),
         coalesce((select w.n from w where w.region = r.region), 0),
         (select min(c.last_contact_at) from c where c.region = r.region and not c.is_hot)
    from r;
end;
$$;
revoke execute on function public.outreach_overview() from public, anon;
grant execute on function public.outreach_overview() to authenticated;

-- Start a session: hot leads of every region that are due first (oldest contact on top), then the cold leads of ONE
-- region — never contacted first, then the oldest contact. 'AUTO' = the region that is furthest behind.
create function public.outreach_start(p_region text, p_size integer, p_message text, p_include_hot boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_region text := upper(coalesce(p_region, 'AUTO'));
  v_size integer := least(greatest(coalesce(p_size, 100), 1), 500);
  v_session uuid;
  v_hot integer := 0;
  v_total integer;
begin
  if not public.can_work_leads() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.outreach_sessions where user_id = v_user and status = 'active') then
    raise exception 'You already have an open session. Finish it first.' using errcode = 'P0001';
  end if;
  -- one queue is built at a time, so two people never get the same lead
  perform pg_advisory_xact_lock(hashtext('hkr_outreach_start'));

  if v_region = 'AUTO' then
    select c.region into v_region
      from public.outreach_candidates() c
     where not c.is_hot
     order by c.last_contact_at asc nulls first,
              array_position(array['US', 'EU', 'UK', 'LATAM', 'ROW'], c.region)
     limit 1;
    v_region := coalesce(v_region, 'US');
  end if;
  if v_region not in ('US', 'EU', 'UK', 'LATAM', 'ROW') then
    raise exception 'Unknown region.' using errcode = '22023';
  end if;

  insert into public.outreach_sessions (user_id, region, requested_size, include_hot, message)
  values (v_user, v_region, v_size, coalesce(p_include_hot, true), nullif(btrim(coalesce(p_message, '')), ''))
  returning id into v_session;

  if coalesce(p_include_hot, true) then
    insert into public.outreach_session_leads (session_id, lead_id, position, is_hot)
    select v_session, c.lead_id, row_number() over (order by c.last_contact_at asc nulls first, c.created_at, c.lead_id), true
      from public.outreach_candidates() c
     where c.is_hot
     order by c.last_contact_at asc nulls first, c.created_at, c.lead_id
     limit v_size;
    get diagnostics v_hot = row_count;
  end if;

  insert into public.outreach_session_leads (session_id, lead_id, position, is_hot)
  select v_session, c.lead_id, v_hot + row_number() over (order by c.last_contact_at asc nulls first, c.created_at, c.lead_id), false
    from public.outreach_candidates() c
   where not c.is_hot and c.region = v_region
   order by c.last_contact_at asc nulls first, c.created_at, c.lead_id
   limit greatest(v_size - v_hot, 0);

  select count(*) into v_total from public.outreach_session_leads where session_id = v_session;
  if v_total = 0 then
    raise exception 'No lead is due in % right now.', v_region using errcode = 'P0002';
  end if;
  return v_session;
end;
$$;
revoke execute on function public.outreach_start(text, integer, text, boolean) from public, anon;
grant execute on function public.outreach_start(text, integer, text, boolean) to authenticated;

-- Owner of the session (or an admin), else an error.
create function public.outreach_session_guard(p_session uuid, p_must_be_active boolean)
returns public.outreach_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare v_s public.outreach_sessions;
begin
  select * into v_s from public.outreach_sessions where id = p_session for update;
  if v_s.id is null or not public.can_work_leads() or not (v_s.user_id = (select auth.uid()) or public.is_admin()) then
    raise exception 'Session not found.' using errcode = '42501';
  end if;
  if p_must_be_active and v_s.status <> 'active' then
    raise exception 'This session is finished.' using errcode = 'P0001';
  end if;
  return v_s;
end;
$$;
revoke execute on function public.outreach_session_guard(uuid, boolean) from public, anon, authenticated;

-- Puts a lead of the session back to "pending" and the lead as it was before (used by Undo and before re-recording).
create function public.outreach_undo_item(p_item public.outreach_session_leads)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_item.result = 'pending' then
    return;
  end if;
  if p_item.event_id is not null then
    delete from public.lead_events where id = p_item.event_id;
  end if;
  update public.leads l
     set outreach_status = p_item.prev_status,
         stage = coalesce(p_item.prev_stage, l.stage),
         lost_reason = case when coalesce(p_item.prev_stage, l.stage) = 'Lost' then coalesce(p_item.prev_lost_reason, l.lost_reason) end,
         whatsapp_status = coalesce(p_item.prev_whatsapp_status, l.whatsapp_status),
         last_contact_at = (select max(coalesce(e.occurred_at, e.created_at)) from public.lead_events e
                             where e.lead_id = l.id and e.kind = 'contact')
   where l.id = p_item.lead_id;
  update public.outreach_session_leads
     set result = 'pending', status_set = null, note = null, done_at = null, event_id = null
   where id = p_item.id;
end;
$$;
revoke execute on function public.outreach_undo_item(public.outreach_session_leads) from public, anon, authenticated;

-- Record what happened with one lead of the session.
--   sent / call  → a contact in the lead's history (and the status, when one is chosen)
--   no_whatsapp  → the number is marked as not on WhatsApp (it leaves every queue)
--   skipped      → nothing is logged (a chosen status is still saved)
create function public.outreach_record(p_item uuid, p_result text, p_status public.lead_outreach_status default null, p_note text default null)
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
            case p_result when 'sent' then 'whatsapp' else 'call' end, p_status, now(), v_s.id, (select auth.uid()))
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
revoke execute on function public.outreach_record(uuid, text, public.lead_outreach_status, text) from public, anon;
grant execute on function public.outreach_record(uuid, text, public.lead_outreach_status, text) to authenticated;

create function public.outreach_undo(p_item uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_item public.outreach_session_leads;
begin
  select * into v_item from public.outreach_session_leads where id = p_item for update;
  if v_item.id is null then
    raise exception 'Lead not in a session.' using errcode = '42501';
  end if;
  perform public.outreach_session_guard(v_item.session_id, true);
  perform public.outreach_undo_item(v_item);
end;
$$;
revoke execute on function public.outreach_undo(uuid) from public, anon;
grant execute on function public.outreach_undo(uuid) to authenticated;

-- Pause / resume (paused time is not counted) and finish (leads still pending go back to the pool).
create function public.outreach_pause(p_session uuid, p_paused boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_s public.outreach_sessions;
begin
  v_s := public.outreach_session_guard(p_session, true);
  if p_paused and v_s.paused_at is null then
    update public.outreach_sessions set paused_at = now() where id = p_session;
  elsif not p_paused and v_s.paused_at is not null then
    update public.outreach_sessions
       set paused_seconds = paused_seconds + greatest(0, extract(epoch from now() - paused_at))::int, paused_at = null
     where id = p_session;
  end if;
end;
$$;
revoke execute on function public.outreach_pause(uuid, boolean) from public, anon;
grant execute on function public.outreach_pause(uuid, boolean) to authenticated;

-- The message can be changed while working; the latest text stays on the session.
create function public.outreach_set_message(p_session uuid, p_message text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.outreach_session_guard(p_session, true);
  update public.outreach_sessions set message = nullif(btrim(coalesce(p_message, '')), '') where id = p_session;
end;
$$;
revoke execute on function public.outreach_set_message(uuid, text) from public, anon;
grant execute on function public.outreach_set_message(uuid, text) to authenticated;

create function public.outreach_finish(p_session uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_s public.outreach_sessions;
begin
  v_s := public.outreach_session_guard(p_session, false);
  if v_s.status = 'finished' then
    return;
  end if;
  update public.outreach_sessions
     set status = 'finished',
         finished_at = coalesce(paused_at, now()),
         paused_at = null
   where id = p_session;
end;
$$;
revoke execute on function public.outreach_finish(uuid) from public, anon;
grant execute on function public.outreach_finish(uuid) to authenticated;

-- Everything the work screen needs in one call: the session, its leads in order and each lead's last contacts and notes.
create function public.outreach_session_data(p_session uuid)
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
               'note', sl.note, 'done_at', sl.done_at,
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
revoke execute on function public.outreach_session_data(uuid) from public, anon;
grant execute on function public.outreach_session_data(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Undo an import: the broadcast history that came WITH the file (contact events tagged with the batch) does not count
-- as "someone touched this lead", so a wrong import of a list with history can still be undone.
-- -----------------------------------------------------------------------------
create or replace function public.undo_lead_import(p_batch_id uuid)
returns table (removed integer, kept integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_removed integer := 0;
  v_total integer := 0;
begin
  if not public.can_work_leads() then
    raise exception 'Not allowed';
  end if;
  if exists (select 1 from public.lead_import_batches where id = p_batch_id and undone_at is not null) then
    raise exception 'This import was already undone';
  end if;

  select count(*) into v_total from public.leads where import_batch_id = p_batch_id;

  with untouched as (
    select l.id
      from public.leads l
     where l.import_batch_id = p_batch_id
       and not exists (
         select 1 from public.lead_events e
          where e.lead_id = l.id
            and e.kind not in ('created', 'import')
            and not (e.kind = 'contact' and e.data ->> 'import_batch' = p_batch_id::text))
  ), deleted as (
    delete from public.leads l using untouched u where l.id = u.id returning 1
  )
  select count(*) into v_removed from deleted;

  update public.lead_import_batches
     set undone_at = now(), undone_by = auth.uid()
   where id = p_batch_id;

  return query select v_removed, v_total - v_removed;
end;
$$;
