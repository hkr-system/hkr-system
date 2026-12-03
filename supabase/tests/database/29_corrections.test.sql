-- Corrections (pgTAP, Dec 3 2026): only the author of a note / escalation or an admin adds one; only notes are corrected in
-- the order timeline; a correction is never changed afterwards.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);
create temp table ids (name text primary key, id uuid);
grant select on ids to authenticated;
insert into ids values ('admin', gen_random_uuid()), ('as', gen_random_uuid()), ('as2', gen_random_uuid());
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', name || '@corr.local', '', now(), now() from ids;
update public.profiles set role = 'admin' where user_id = (select id from ids where name = 'admin');
update public.profiles set role = 'account_specialist' where user_id in (select id from ids where name like 'as%');
create function pg_temp.login(p_name text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from ids where name = p_name)::text, 'role', 'authenticated')::text, true);
end $$;
create temp table t (o uuid, a uuid, note uuid, st uuid);
grant select on t to authenticated;
insert into t (o, a) select o.id, o.account_id from public.orders o order by o.created_at limit 1;
insert into public.order_events (id, order_id, account_id, kind, body, user_id)
values ('00000000-0000-0000-0000-0000000000e1', (select o from t), (select a from t), 'note', 'Bank date 24 Nov', (select id from ids where name = 'as')),
       ('00000000-0000-0000-0000-0000000000e2', (select o from t), (select a from t), 'status', null, null);

select pg_temp.login('as');
select lives_ok($$ insert into public.corrections (account_id, target_table, target_id, body)
  values ((select a from t), 'order_events', '00000000-0000-0000-0000-0000000000e1', 'Bank date unknown — 24 Nov was the recording day') $$,
  'the author corrects her note');
select throws_ok($$ insert into public.corrections (account_id, target_table, target_id, body)
  values ((select a from t), 'order_events', '00000000-0000-0000-0000-0000000000e2', 'x') $$, '23514', null, 'a status line is not corrected');
select pg_temp.login('as2');
select throws_ok($$ insert into public.corrections (account_id, target_table, target_id, body)
  values ((select a from t), 'order_events', '00000000-0000-0000-0000-0000000000e1', 'x') $$, '42501', null, 'someone else cannot correct it');
select is((select count(*)::int from public.corrections where target_id = '00000000-0000-0000-0000-0000000000e1'), 1, 'but she reads the correction');
update public.corrections set body = 'changed' where target_id = '00000000-0000-0000-0000-0000000000e1';
select pg_temp.login('admin');
select is((select body from public.corrections where target_id = '00000000-0000-0000-0000-0000000000e1'),
  'Bank date unknown — 24 Nov was the recording day', 'a correction cannot be changed');
select lives_ok($$ insert into public.corrections (account_id, target_table, target_id, body)
  values ((select a from t), 'order_events', '00000000-0000-0000-0000-0000000000e1', 'Value date checked: 25 Nov') $$, 'an admin adds one too');
select * from finish();
rollback;
