-- Collected by the intermediary (pgTAP, Dec 3 2026): never money received by HKR; a confirmed deposit lets the order be Deposit
-- paid; a collected balance never allows Balance paid; the intermediary's USD balance settlement expects everything still due
-- and, once confirmed, settles the collections.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);
create temp table ids (name text primary key, id uuid);
grant select on ids to authenticated;
insert into ids values ('admin', gen_random_uuid()), ('as', gen_random_uuid());
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', name || '@coll.local', '', now(), now() from ids;
update public.profiles set role = 'admin' where user_id = (select id from ids where name = 'admin');
update public.profiles set role = 'account_specialist' where user_id = (select id from ids where name = 'as');
create function pg_temp.login(p_name text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from ids where name = p_name)::text, 'role', 'authenticated')::text, true);
end $$;
insert into public.intermediaries (id, name) values ('00000000-0000-0000-0000-0000000000a1', 'Coll Test Intermediary');
create temp table t (o uuid, a uuid, total numeric, dep numeric);
grant select on t to authenticated;
insert into t select o.id, o.account_id, o.total_usd, o.deposit_due_usd from public.orders o where o.total_usd > 1000 and o.deposit_due_usd > 0
  order by o.created_at limit 1;
delete from public.payments where order_id = (select o from t);
update public.orders set status = 'invoiced', deposit_with_intermediary = false where id = (select o from t);

select pg_temp.login('as');
insert into public.intermediary_collections (order_id, account_id, intermediary_id, type, amount_usd, original_currency, original_amount, fx_rate)
values ((select o from t), (select a from t), '00000000-0000-0000-0000-0000000000a1', 'deposit', (select dep from t), 'EUR', 4000, 1.08);
select is((select status::text from public.intermediary_collections where order_id = (select o from t)), 'awaiting_confirmation',
  'the specialist records what the intermediary collected (waits for an admin)');
update public.intermediary_collections set status = 'confirmed' where order_id = (select o from t);
select is((select status::text from public.intermediary_collections where order_id = (select o from t)), 'awaiting_confirmation',
  'only an admin confirms it (the specialist''s update changes nothing)');

select pg_temp.login('admin');
update public.intermediary_collections set status = 'confirmed' where order_id = (select o from t);
select is((select status::text from public.orders where id = (select o from t)), 'deposit_paid', 'a confirmed deposit collected by the intermediary → Deposit paid');
select is((select deposit_confirmed from public.order_overview where id = (select o from t)), 0::numeric, 'but nothing counts as received by HKR');

-- balance collected by the intermediary: no Balance paid
reset role;
update public.orders set status = 'ready_to_ship' where id = (select o from t);
select pg_temp.login('as');
insert into public.intermediary_collections (order_id, account_id, intermediary_id, type, amount_usd)
values ((select o from t), (select a from t), '00000000-0000-0000-0000-0000000000a1', 'balance', (select total - dep from t));
select pg_temp.login('admin');
update public.intermediary_collections set status = 'confirmed' where order_id = (select o from t) and type = 'balance';
select is((select status::text from public.orders where id = (select o from t)), 'ready_to_ship', 'a collected balance does not make the order Balance paid');
select pg_temp.login('as');
select throws_ok($$ update public.orders set status = 'balance_paid' where id = (select o from t) $$, '23514', null,
  'nor can it be set by hand: the goods wait for the USD in Hong Kong');

-- the settlement from the intermediary
insert into public.payments (order_id, account_id, type, amount, paid_by_intermediary_id)
values ((select o from t), (select a from t), 'balance', (select total - 50 from t), '00000000-0000-0000-0000-0000000000a1');
select is((select expected_amount from public.payments where order_id = (select o from t) and paid_by_intermediary_id is not null),
  (select total from t), 'a balance settlement expects everything still due (deposit held + balance)');
select is((select difference from public.payments where order_id = (select o from t) and paid_by_intermediary_id is not null), -50::numeric,
  'a short settlement shows the difference (owed by the intermediary)');
select pg_temp.login('admin');
update public.payments set status = 'confirmed' where order_id = (select o from t) and paid_by_intermediary_id is not null;
select is((select count(*)::int from public.intermediary_collections where order_id = (select o from t) and settled_payment_id is not null), 2,
  'confirming the settlement settles what the intermediary held');
select * from finish();
rollback;
