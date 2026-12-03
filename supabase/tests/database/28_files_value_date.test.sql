-- Atreyi's feedback (pgTAP, Dec 3 2026): files are renamed / replaced / archived with a history and never deleted
-- (INV-HK, CN, PL admin only; restore admin only); a payment's bank value date may stay empty ("not verified yet").
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);
create temp table ids (name text primary key, id uuid);
grant select on ids to authenticated;
insert into ids values ('admin', gen_random_uuid()), ('as', gen_random_uuid()), ('bd', gen_random_uuid());
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', name || '@files.local', '', now(), now() from ids;
update public.profiles set role = 'admin' where user_id = (select id from ids where name = 'admin');
update public.profiles set role = 'account_specialist' where user_id = (select id from ids where name = 'as');
update public.profiles set role = 'bd' where user_id = (select id from ids where name = 'bd');
create function pg_temp.login(p_name text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from ids where name = p_name)::text, 'role', 'authenticated')::text, true);
end $$;

create temp table t (o uuid, a uuid);
grant select on t to authenticated;
insert into t select o.id, o.account_id from public.orders o order by o.created_at limit 1;
insert into public.files (id, account_id, owner_table, owner_id, kind, storage_path, file_name) values
  ('00000000-0000-0000-0000-00000000f001', (select a from t), 'orders', (select o from t), 'OTHER', 'x/f1.pdf', 'COPY_ORD-01_OTHER.pdf'),
  ('00000000-0000-0000-0000-00000000f002', (select a from t), 'orders', (select o from t), 'INV-HK', 'x/f2.pdf', 'ORD-01_INV-HK.pdf'),
  ('00000000-0000-0000-0000-00000000f003', (select a from t), 'orders', (select o from t), 'PP-DEP', 'x/f3.pdf', 'ORD-01_PP-DEP.pdf'),
  ('00000000-0000-0000-0000-00000000f004', (select a from t), 'orders', (select o from t), 'PP-DEP', 'x/f4.pdf', 'ORD-01_PP-DEP_v2.pdf');

select pg_temp.login('as');
insert into public.payments (order_id, account_id, type, amount, proof_file_id)
values ((select o from t), (select a from t), 'deposit', 100, '00000000-0000-0000-0000-00000000f003');
select is((select received_at from public.payments where proof_file_id = '00000000-0000-0000-0000-00000000f003'), null::date,
  'a payment recorded without a bank value date keeps it empty (not verified yet)');

select lives_ok($$ select public.file_rename('00000000-0000-0000-0000-00000000f001', 'Fix_duplicate.pdf') $$, 'specialist renames a file');
select is((select count(*)::int from public.file_events where file_id = '00000000-0000-0000-0000-00000000f001' and action = 'rename'), 1,
  'the rename is in the file history');
select throws_ok($$ select public.file_archive('00000000-0000-0000-0000-00000000f002', 'wrong') $$, '42501', null,
  'specialist cannot archive our invoice (INV-HK)');
select throws_ok($$ select public.file_archive('00000000-0000-0000-0000-00000000f001', '  ') $$, '22023', null, 'archiving needs a reason');
select lives_ok($$ select public.file_archive('00000000-0000-0000-0000-00000000f001', 'duplicate of the order copy') $$,
  'specialist archives a duplicate');
select throws_ok($$ select public.file_restore('00000000-0000-0000-0000-00000000f001') $$, '42501', null, 'only an admin restores');
select lives_ok($$ select public.file_replace('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-00000000f004') $$,
  'specialist replaces a deposit proof with a new version');

select pg_temp.login('admin');
select is((select proof_file_id from public.payments where order_id = (select o from t) and amount = 100 and type = 'deposit'
           order by created_at desc limit 1), '00000000-0000-0000-0000-00000000f004'::uuid, 'the payment proof follows the new version');
select ok((select archived_at is not null from public.files where id = '00000000-0000-0000-0000-00000000f003'), 'the old version is archived, not deleted');
select lives_ok($$ select public.file_restore('00000000-0000-0000-0000-00000000f001') $$, 'admin restores an archived file');

select pg_temp.login('bd');
select throws_ok($$ select public.file_rename('00000000-0000-0000-0000-00000000f001', 'x.pdf') $$, '42501', null, 'a bd user does not manage files');
select * from finish();
rollback;
