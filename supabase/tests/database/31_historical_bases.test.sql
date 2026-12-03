-- Historical orders (pgTAP, Dec 3 2026): no client list link; base price per line from the base in force on the order date;
-- the specialist / bd of the account read and correct it (logged, with a reason) — never orders_finance.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);
create temp table ids (name text primary key, id uuid);
grant select on ids to authenticated;
insert into ids values ('admin', gen_random_uuid()), ('as', gen_random_uuid()), ('bd', gen_random_uuid());
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', name || '@hist.local', '', now(), now() from ids;
update public.profiles set role = 'admin' where user_id = (select id from ids where name = 'admin');
update public.profiles set role = 'account_specialist' where user_id = (select id from ids where name = 'as');
update public.profiles set role = 'bd' where user_id = (select id from ids where name = 'bd');
create function pg_temp.login(p_name text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from ids where name = p_name)::text, 'role', 'authenticated')::text, true);
end $$;
create temp table t (o uuid, line uuid, model text, gb int, other uuid);
grant select on t to authenticated;
insert into t (o, line, model, gb)
  select l.order_id, l.id, l.model, l.storage_gb from public.order_lines l join public.orders o on o.id = l.order_id
   where l.model like 'iPhone%' and not o.historical order by o.created_at limit 1;
update t set other = (select id from public.orders where id <> (select o from t) and not historical limit 1);
update public.orders set order_date = '2026-02-01' where id = (select o from t);
set local session_replication_role = replica;  -- test set-up only: an old base version, as if approved back then
insert into public.price_lists (id, brand, status, valid_from, version) values ('00000000-0000-0000-0000-0000000000b1', 'iphone', 'superseded', '2026-01-15', 900);
insert into public.price_list_rows (price_list_id, model, storage_gb, price_usd) select '00000000-0000-0000-0000-0000000000b1', model, gb, 123.45 from t;
set local session_replication_role = origin;

select pg_temp.login('as');
update public.orders set historical = true where id = (select o from t);
select is((select count(*)::int from public.order_lines where order_id = (select o from t) and price_list_row_id is not null), 0,
  'a historical order is not linked to a client list');
select is((select count(*)::int from public.order_lines_finance), 0, 'the specialist still reads no finance table');
select is((select base_price_usd from public.historical_base_prices((select o from t)) where order_line_id = (select line from t)), 123.45::numeric,
  'the base price comes from the base in force on the order date');
select throws_ok($$ select public.historical_set_base((select line from t), 130, ' ') $$, '22023', null, 'a correction needs a reason');
select lives_ok($$ select public.historical_set_base((select line from t), 130, 'list sent on 20 Jan') $$, 'the specialist corrects it');
select is((select before_usd::text || ' → ' || after_usd::text from public.base_price_changes where order_id = (select o from t)), '123.45 → 130.00',
  'the change is logged');
select throws_ok($$ select public.historical_set_base((select id from public.order_lines where order_id = (select other from t) limit 1), 1, 'x') $$,
  '23514', null, 'only historical orders are corrected by hand');

select pg_temp.login('bd');
select is((select count(*)::int from public.historical_base_prices((select o from t))), 0, 'a bd without the account sees nothing');

select pg_temp.login('admin');
select ok((select base_cost_usd from public.orders_finance where order_id = (select o from t)) is not null, 'the admin margin uses the corrected base');
select * from finish();
rollback;
