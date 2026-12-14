-- Leads → Outreach (pgTAP, Dec 10 2026): the queue rule (72 exact hours, hot first, one region, nobody twice), the
-- status ↔ stage link, the contact history, undo, editing a saved record (Dec 14 2026), and who sees what.
begin;
create extension if not exists pgtap with schema extensions;
select plan(51);

create temp table ids (name text primary key, id uuid);
grant select on ids to authenticated;
insert into ids values ('admin', gen_random_uuid()), ('bd', gen_random_uuid()), ('bd2', gen_random_uuid()), ('as', gen_random_uuid());
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', name || '@outreach.local', '', now(), now() from ids;
update public.profiles set role = 'admin' where user_id = (select id from ids where name = 'admin');
update public.profiles set role = 'bd' where user_id in (select id from ids where name like 'bd%');
update public.profiles set role = 'account_specialist' where user_id = (select id from ids where name = 'as');
create function pg_temp.login(p_name text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from ids where name = p_name)::text, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- a world of its own: every other lead is closed for the test
update public.leads set stage = 'Lost', lost_reason = 'test' where stage <> 'Lost';

create temp table t (name text primary key, id uuid);
grant select on t to authenticated;
with ins as (
  insert into public.leads (company, country, market, phone_e164, whatsapp_status, source)
  values ('T US never',   'US', 'US',    '+13055557001', 'yes', 'pgtap'),
         ('T US old',     'US', 'US',    '+13055557002', 'yes', 'pgtap'),
         ('T US older',   'US', 'US',    '+13055557003', 'business', 'pgtap'),
         ('T US fresh',   'US', 'US',    '+13055557004', 'yes', 'pgtap'),
         ('T US nowa',    'US', 'US',    '+13055557005', 'no',  'pgtap'),
         ('T EU hot due', 'NL', 'EU',    '+31612007006', 'yes', 'pgtap'),
         ('T EU hot now', 'NL', 'EU',    '+31612007007', 'yes', 'pgtap'),
         ('T UK old',     'GB', 'EU',    '+447700900708', 'yes', 'pgtap'),
         ('T CO never',   'CO', 'LATAM', '+573005557009', 'yes', 'pgtap')
  returning company, id)
insert into t select company, id from ins;

-- history written as it happened (occurred_at), the way the import does
insert into public.lead_events (lead_id, kind, channel, occurred_at, body, user_id, outcome)
select t.id, 'contact', 'whatsapp', now() - v.ago, 'broadcast', null, v.outcome::public.lead_outreach_status
  from (values ('T US old', interval '100 hours', null), ('T US older', interval '300 hours', null),
               ('T US fresh', interval '71 hours 59 minutes', null), ('T US nowa', interval '400 hours', null),
               ('T EU hot due', interval '72 hours 1 minute', 'interested'), ('T EU hot now', interval '2 hours', 'interested'),
               ('T UK old', interval '500 hours', null)) v(name, ago, outcome)
  join t on t.name = v.name;

select is((select outreach_status::text || '/' || stage::text from public.leads where id = (select id from t where name = 'T US old')),
  'no_response/Contacted', 'a first contact without a status = No response, stage Contacted');
select is((select outreach_status::text || '/' || stage::text from public.leads where id = (select id from t where name = 'T EU hot due')),
  'interested/Replied', 'Interested moves the stage to Replied');
select ok((select last_contact_at < now() - interval '72 hours' from public.leads where id = (select id from t where name = 'T EU hot due')),
  'last contact = when it happened, not when the row was written');
select is(public.lead_region('GB', 'EU', '+447700900708'), 'UK', 'the UK is its own region');

-- who may enter a queue
select pg_temp.login('bd');
select throws_ok($$ select * from public.outreach_candidates() $$, '42501', null, 'outreach_candidates is internal');
select is((select hot_due from public.outreach_overview() where region = 'EU'), 1, 'overview: one hot lead due in Europe (the one contacted 2 hours ago rests)');
select is((select cold_ready from public.outreach_overview() where region = 'US'), 3, 'overview: 3 US leads ready (71 h 59 min ago and no-WhatsApp are out)');
select is((select never_contacted from public.outreach_overview() where region = 'US'), 1, 'overview: 1 US lead never contacted');
select is((select waiting from public.outreach_overview() where region = 'US'), 1, 'overview: 1 US lead resting');

-- a queue: hot first (any region), then the region — never contacted, then the oldest contact
create temp table s (name text primary key, id uuid);
grant select, insert on s to authenticated;
insert into s values ('bd', public.outreach_start('US', 10, 'Hello', true));
select is((select array_agg(l.company order by sl.position) from public.outreach_session_leads sl join public.leads l on l.id = sl.lead_id
            where sl.session_id = (select id from s where name = 'bd')),
  array['T EU hot due', 'T US never', 'T US older', 'T US old'], 'queue: hot lead first, then never contacted, then the oldest contact — only the US');
select throws_ok($$ select public.outreach_start('US', 10, 'x', true) $$, 'P0001', null, 'one open session per person');

-- a second person at the same time gets none of those leads
select pg_temp.login('bd2');
select throws_ok($$ select public.outreach_start('US', 10, 'x', true) $$, 'P0002', null, 'second person: nothing left in the US');
insert into s values ('bd2', public.outreach_start('AUTO', 10, null, true));
select is((select region from public.outreach_sessions where id = (select id from s where name = 'bd2')), 'LATAM',
  'Auto: the region with a lead never contacted goes first');
select is((select count(*)::int from public.outreach_sessions), 1, 'a bd user sees only her own session');

-- record, status, undo
select pg_temp.login('bd');
create temp table it as
  select l.company, sl.id from public.outreach_session_leads sl join public.leads l on l.id = sl.lead_id
   where sl.session_id = (select id from s where name = 'bd');
grant select on it to authenticated;
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US never'), 'sent', null, 'first message') $$, 'record: message sent');
select is((select outreach_status::text || '/' || stage::text || '/' || (last_contact_at > now() - interval '1 minute')::text
             from public.leads where id = (select id from t where name = 'T US never')),
  'no_response/Contacted/true', 'sent: No response, Contacted, last contact now');
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US old'), 'call', 'not_interested', null) $$, 'record: call → Not interested');
select is((select stage::text || '/' || lost_reason from public.leads where id = (select id from t where name = 'T US old')),
  'Lost/Not interested', 'Not interested → Lost with that reason');
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US older'), 'no_whatsapp') $$, 'record: not on WhatsApp');
select is((select whatsapp_status from public.leads where id = (select id from t where name = 'T US older')), 'no', 'the number is marked as not on WhatsApp');
select lives_ok($$ select public.outreach_undo((select id from it where company = 'T US old')) $$, 'undo');
select is((select outreach_status::text || '/' || stage::text || '/' || (last_contact_at < now() - interval '99 hours')::text
             from public.leads where id = (select id from t where name = 'T US old')),
  'no_response/Contacted/true', 'undo: status, stage and last contact are back');

-- editing a saved record (work screen v2, Dec 14 2026): the contact keeps the time at which it really happened
select pg_temp.logout();
update public.lead_events set occurred_at = now() - interval '2 days'
 where id = (select event_id from public.outreach_session_leads where id = (select id from it where company = 'T US never'));
select pg_temp.login('bd');
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US never'), 'call', 'interested', 'edited note') $$,
  'edit: a saved record is saved again');
select is((select e.channel || '/' || e.outcome::text || '/' || (e.occurred_at < now() - interval '47 hours')::text || '/' || e.body
             from public.lead_events e
            where e.id = (select event_id from public.outreach_session_leads where id = (select id from it where company = 'T US never'))),
  'call/interested/true/Call made — edited note', 'edit: message → call with a status and a note, dated when it happened');
select is((select count(*)::int from public.lead_events where lead_id = (select id from t where name = 'T US never') and kind = 'contact'),
  1, 'edit: the contact is not logged twice');
select is((select outreach_status::text || '/' || (last_contact_at < now() - interval '47 hours')::text
             from public.leads where id = (select id from t where name = 'T US never')),
  'interested/true', 'edit: the lead takes the new status and its last contact does not move to today');
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US never'), 'skipped') $$, 'edit: contact → no contact');
select is((select (last_contact_at is null)::text || '/' || coalesce(outreach_status::text, 'none')
             from public.leads where id = (select id from t where name = 'T US never')),
  'true/none', 'no contact: the contact left the history and the lead is as before');
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US never'), 'sent') $$, 'edit: no contact → message sent');
select is((select (last_contact_at > now() - interval '1 minute')::text from public.leads where id = (select id from t where name = 'T US never')),
  'true', 'a record that was not a contact before is dated now');
select ok((select (d -> 'leads' -> 0) ? 'event_id' and (d -> 'leads' -> 0) ? 'prev_status'
             from (select public.outreach_session_data((select id from s where name = 'bd')) as d) x),
  'the work screen gets each record''s history entry and the status before it');

-- a message AND a call for the same lead (Dec 14 2026): two contacts, each keeps its own time when the record is edited
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US never'), 'sent_call', 'interested', 'both') $$,
  'record: message + call');
select is((select string_agg(channel, ',' order by channel) from public.lead_events
            where lead_id = (select id from t where name = 'T US never') and kind = 'contact'),
  'call,whatsapp', 'message + call: two contacts in the history, one per channel');
select is((select sent::text || '/' || calls::text from public.outreach_session_stats where session_id = (select id from s where name = 'bd')),
  '1/1', 'message + call counts as one message and one call');
select is((select e.body || '/' || e.outcome::text from public.lead_events e
            where e.id = (select event_id2 from public.outreach_session_leads where id = (select id from it where company = 'T US never'))),
  'Call made — both/interested', 'the status and the note go with the call');
select pg_temp.logout();
update public.lead_events set occurred_at = now() - interval '2 days'
 where id = (select event_id from public.outreach_session_leads where id = (select id from it where company = 'T US never'));
update public.lead_events set occurred_at = now() - interval '1 day'
 where id = (select event_id2 from public.outreach_session_leads where id = (select id from it where company = 'T US never'));
select pg_temp.login('bd');
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US never'), 'sent_call', null, 'both again') $$,
  'edit: message + call saved again');
select is((select (m.occurred_at < now() - interval '47 hours')::text || '/' || (c.occurred_at between now() - interval '25 hours' and now() - interval '23 hours')::text
             from public.outreach_session_leads sl
             join public.lead_events m on m.id = sl.event_id
             join public.lead_events c on c.id = sl.event_id2
            where sl.id = (select id from it where company = 'T US never')),
  'true/true', 'edit: the message and the call each keep their own time');
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US never'), 'call') $$, 'edit: message + call → only the call');
select is((select count(*)::text || '/' || max(channel) || '/' || bool_and(occurred_at < now() - interval '23 hours')::text
             from public.lead_events where lead_id = (select id from t where name = 'T US never') and kind = 'contact'),
  '1/call/true', 'the message left the history; the call stays with its time');
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US never'), 'sent_call') $$, 'edit: the message is added back');
select lives_ok($$ select public.outreach_undo((select id from it where company = 'T US never')) $$, 'undo a message + call record');
select is((select count(*)::int from public.lead_events where lead_id = (select id from t where name = 'T US never') and kind = 'contact'),
  0, 'undo: both contacts are taken out');
select lives_ok($$ select public.outreach_record((select id from it where company = 'T US never'), 'sent') $$, 'record again: message sent');
select ok((select (d -> 'leads' -> 0) ? 'event_id2' from (select public.outreach_session_data((select id from s where name = 'bd')) as d) x),
  'the work screen gets the second history entry of a record');
select pg_temp.login('bd2');
select throws_ok($$ select public.outreach_record((select id from it where company = 'T US old'), 'sent') $$, '42501', null,
  'someone else cannot record in my session');

-- finish: the leads not worked go back to the pool; the worked one rests 72 hours
select pg_temp.login('bd');
select lives_ok($$ select public.outreach_finish((select id from s where name = 'bd')) $$, 'finish');
insert into s values ('bd-next', public.outreach_start('US', 10, null, true));
select is((select array_agg(l.company order by sl.position) from public.outreach_session_leads sl join public.leads l on l.id = sl.lead_id
            where sl.session_id = (select id from s where name = 'bd-next')),
  array['T EU hot due', 'T US old'], 'next queue: the lead contacted a minute ago and the number without WhatsApp do not come back');

-- roles
select pg_temp.login('as');
select throws_ok($$ select public.outreach_start('US', 10, null, true) $$, '42501', null, 'the account specialist cannot start a session');
select is((select count(*)::int from public.outreach_sessions), 0, 'and sees no sessions');
select pg_temp.login('admin');
select is((select count(*)::int from public.outreach_sessions where created_at > now() - interval '1 minute'), 3, 'the admin sees every session');
select pg_temp.logout();
select is((select count(*)::int from public.security_check()), 0, 'security_check is clean');

select * from finish();
rollback;
