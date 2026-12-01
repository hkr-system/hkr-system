-- Door to door in GBP for the UK (pgTAP, Dec 1 2026): a set-up can say currency GBP (still admin only); a door-to-door send
-- records EUR or GBP, nothing else.
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);
create temp table ids (name text primary key, id uuid);
grant select on ids to authenticated;
insert into ids values ('admin', gen_random_uuid()), ('as', gen_random_uuid());
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', name || '@gbp.local', '', now(), now() from ids;
update public.profiles set role = 'admin' where user_id = (select id from ids where name = 'admin');
update public.profiles set role = 'account_specialist' where user_id = (select id from ids where name = 'as');
create function pg_temp.login(p_name text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from ids where name = p_name)::text, 'role', 'authenticated')::text, true);
end $$;
insert into public.intermediaries (name) values ('GBP Test Co');

select pg_temp.login('as');
select throws_ok($$ update public.intermediaries set d2d = '{"enabled": true, "currency": "GBP"}' where name = 'GBP Test Co' $$, '42501', null,
  'specialist cannot set a GBP set-up either');
select pg_temp.login('admin');
select lives_ok($$ update public.intermediaries set d2d = '{"enabled": true, "currency": "GBP", "ship_amount": 1, "ship_currency": "GBP"}' where name = 'GBP Test Co' $$,
  'admin sets a GBP set-up');
reset role;
select set_config('request.jwt.claims', '', true);
select lives_ok($$ insert into public.price_list_sends (price_list_id, account_id, variant, via_intermediary_id, fx_rate, d2d_currency)
  select l.id, l.account_id, 'd2d', (select id from public.intermediaries where name = 'GBP Test Co'), 1.3200, 'GBP'
  from public.price_lists l where l.account_id is not null and l.status in ('approved', 'superseded') limit 1 $$, 'a GBP door-to-door send is recorded');
select throws_ok($$ insert into public.price_list_sends (price_list_id, account_id, variant, d2d_currency)
  select l.id, l.account_id, 'd2d', 'CHF' from public.price_lists l where l.account_id is not null and l.status in ('approved', 'superseded') limit 1 $$,
  '23514', null, 'only EUR or GBP');
select * from finish();
rollback;
