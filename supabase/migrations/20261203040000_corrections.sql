-- Corrections to submitted notes and escalations (Atreyi's feedback, Gabriel Dec 3 2026). A note or an escalation is never
-- rewritten: a correction is added, linked to the original, and the original shows as superseded / corrected — author,
-- time and audit history of both stay. Who: the author of the original or an admin. Corrections are never edited or deleted.
create table public.corrections (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references public.accounts (id) on delete cascade,
  target_table  text not null check (target_table in ('order_events', 'escalations')),
  target_id     uuid not null,
  body          text not null check (length(btrim(body)) > 0),
  created_at    timestamptz not null default now(),
  created_by    uuid,
  updated_at    timestamptz not null default now()
);
create index corrections_target_idx on public.corrections (target_table, target_id, created_at);
select public.setup_table('public.corrections');

create function public.corrections_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_account uuid; v_author uuid;
begin
  if new.target_table = 'order_events' then
    select e.account_id, e.user_id into v_account, v_author from public.order_events e where e.id = new.target_id and e.kind = 'note';
    if v_account is null then raise exception 'Only a note can be corrected.' using errcode = '23514'; end if;
  else
    select e.account_id, e.created_by into v_account, v_author from public.escalations e where e.id = new.target_id;
    if v_account is null then raise exception 'Escalation not found.' using errcode = '23514'; end if;
  end if;
  if (select auth.uid()) is not null and not public.is_admin() and v_author is distinct from (select auth.uid()) then
    raise exception 'Only the author or an admin adds a correction.' using errcode = '42501';
  end if;
  new.account_id := v_account;
  return new;
end;
$$;
revoke execute on function public.corrections_check() from public, anon, authenticated;
create trigger corrections_check
  before insert on public.corrections
  for each row execute function public.corrections_check();

create policy corrections_read on public.corrections
  for select to authenticated using (public.has_account_access(account_id));
create policy corrections_insert on public.corrections
  for insert to authenticated with check ((select public.is_staff()) and public.has_account_access(account_id));
-- no update / delete policy: a correction stays as written
