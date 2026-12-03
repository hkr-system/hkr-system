-- Files: rename, replace (new version), archive / restore (Atreyi's feedback, Gabriel Dec 3 2026).
-- Nothing is ever deleted: an archived file stays in the bucket and in the list ("Show archived"), with who / when / why.
-- Admin + account specialist manage files of the accounts they can see; our invoice (INV-HK), credit notes (CN) and price
-- lists (PL) are protected: only the admin. Restoring an archived file: admin only.

alter table public.files
  add column if not exists archived_at    timestamptz,
  add column if not exists archived_by    uuid references auth.users (id) on delete set null,
  add column if not exists archive_reason text,
  add column if not exists replaces_id    uuid references public.files (id) on delete set null;
comment on column public.files.archived_at is 'Archived (hidden from the lists, never deleted); restore = admin';
comment on column public.files.replaces_id is 'This file is the new version of that one (Replace)';
create index if not exists files_replaces_idx on public.files (replaces_id);

-- History of every change to a file, readable by whoever sees the account (the audit log is admin only)
create table public.file_events (
  id          uuid primary key default gen_random_uuid(),
  file_id     uuid not null references public.files (id) on delete cascade,
  account_id  uuid not null references public.accounts (id) on delete cascade,
  action      text not null check (action in ('rename', 'replace', 'archive', 'restore')),
  detail      text,
  user_id     uuid,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz not null default now()
);
create index file_events_file_idx on public.file_events (file_id, created_at);
select public.setup_table('public.file_events');
create policy file_events_read on public.file_events
  for select to authenticated using (public.has_account_access(account_id));
-- written only by the functions below (security definer)

create or replace function public.file_protected(p_kind text) returns boolean
language sql immutable set search_path = '' as $$ select p_kind in ('INV-HK', 'CN', 'PL') $$;

-- may the current user rename / replace / archive this file?
create or replace function public.file_can_manage(p_file uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.files f
     where f.id = p_file
       and public.has_account_access(f.account_id)
       and (public.is_admin()
            or (public.current_app_role() = 'account_specialist' and not public.file_protected(f.kind::text))));
$$;

create or replace function public.file_log(p_file public.files, p_action text, p_detail text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.file_events (file_id, account_id, action, detail, user_id)
  values (p_file.id, p_file.account_id, p_action, p_detail, auth.uid());
  if p_file.owner_table = 'orders' and p_file.owner_id is not null then
    insert into public.order_events (order_id, account_id, kind, file_id, body, user_id)
    values (p_file.owner_id, p_file.account_id, 'file', p_file.id, p_detail, auth.uid());
  end if;
end $$;

create or replace function public.file_rename(p_file uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare f public.files; v_name text := btrim(coalesce(p_name, ''));
begin
  if not public.file_can_manage(p_file) then
    raise exception 'You cannot change this file (our invoice, credit notes and price lists: admin only).' using errcode = '42501';
  end if;
  if v_name = '' or length(v_name) > 200 or v_name ~ '[/\\]' then
    raise exception 'Write a file name (no / or \).' using errcode = '22023';
  end if;
  select * into f from public.files where id = p_file;
  if f.file_name = v_name then return; end if;
  update public.files set file_name = v_name where id = p_file;
  perform public.file_log(f, 'rename', format('Renamed: %s → %s', f.file_name, v_name));
end $$;

create or replace function public.file_archive(p_file uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare f public.files; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not public.file_can_manage(p_file) then
    raise exception 'You cannot change this file (our invoice, credit notes and price lists: admin only).' using errcode = '42501';
  end if;
  if v_reason is null then raise exception 'Write why the file is archived.' using errcode = '22023'; end if;
  select * into f from public.files where id = p_file;
  if f.archived_at is not null then return; end if;
  update public.files set archived_at = now(), archived_by = auth.uid(), archive_reason = v_reason where id = p_file;
  perform public.file_log(f, 'archive', format('Archived: %s (%s)', f.file_name, v_reason));
end $$;

-- p_new was just uploaded (registerFile) next to the old one: same account and same place (order / account / RMA)
create or replace function public.file_replace(p_old uuid, p_new uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.files; n public.files;
begin
  if not public.file_can_manage(p_old) then
    raise exception 'You cannot change this file (our invoice, credit notes and price lists: admin only).' using errcode = '42501';
  end if;
  select * into o from public.files where id = p_old;
  select * into n from public.files where id = p_new;
  if n.id is null or n.account_id <> o.account_id or n.owner_table <> o.owner_table or n.owner_id is distinct from o.owner_id
     or n.id = o.id or n.replaces_id is not null then
    raise exception 'The new version must be uploaded to the same place.' using errcode = '22023';
  end if;
  update public.files set replaces_id = o.id, rma_unit_id = coalesce(rma_unit_id, o.rma_unit_id) where id = n.id;
  update public.files set archived_at = now(), archived_by = auth.uid(), archive_reason = format('Replaced by %s', n.file_name)
   where id = o.id and archived_at is null;
  -- a payment proof follows its new version (the old one stays reachable from the archive)
  update public.payments set proof_file_id = n.id where proof_file_id = o.id;
  perform public.file_log(o, 'replace', format('Replaced: %s → %s', o.file_name, n.file_name));
end $$;

create or replace function public.file_restore(p_file uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare f public.files;
begin
  if not public.is_admin() then raise exception 'Only an admin restores a file.' using errcode = '42501'; end if;
  select * into f from public.files where id = p_file;
  if f.id is null or f.archived_at is null then return; end if;
  update public.files set archived_at = null, archived_by = null, archive_reason = null where id = p_file;
  perform public.file_log(f, 'restore', format('Restored: %s', f.file_name));
end $$;

revoke all on function public.file_log(public.files, text, text) from public, anon, authenticated;
revoke all on function public.file_can_manage(uuid), public.file_rename(uuid, text), public.file_archive(uuid, text),
  public.file_replace(uuid, uuid), public.file_restore(uuid) from public, anon;
grant execute on function public.file_can_manage(uuid), public.file_rename(uuid, text), public.file_archive(uuid, text),
  public.file_replace(uuid, uuid), public.file_restore(uuid) to authenticated;

-- the client portal never shows an archived file
create or replace view public.portal_files as
select f.id, f.owner_table, f.owner_id, f.rma_unit_id, f.kind::text as kind, f.file_name, f.mime_type, f.size_bytes,
       f.created_at, f.storage_path
  from public.files f
 where f.account_id = public.portal_account_id() and public.portal_file_kind_visible(f.kind::text)
   and f.archived_at is null
   and (f.owner_table <> 'credit_notes'
        or exists (select 1 from public.credit_notes c where c.id = f.owner_id and c.status in ('issued', 'applied')));

-- an archived client label no longer counts for "Clear to ship" (same view as 20261102020000, one condition added)
create or replace view public.order_overview
with (security_invoker = true)
as
select o.id, o.account_id, o.number, o.status, o.order_date, o.pieces, o.total_usd, o.eta_date, o.updated_at,
       o.delivery_setup,
       a.code as account_code, a.name as account_name, a.market,
       (o.partner_invoice_eur is not null) as pays_in_eur,           -- the client pays an intermediary invoice in EUR (reference)
       o.total_usd as payable_total,                                   -- what reaches us, in USD
       case when o.deposit_with_intermediary then 0 else o.deposit_due_usd end as deposit_payable,
       coalesce((select sum(p.amount) from public.payments p
                  where p.order_id = o.id and p.type = 'deposit' and p.status = 'confirmed'), 0) as deposit_confirmed,
       coalesce((select sum(p.amount) from public.payments p
                  where p.order_id = o.id and p.type = 'balance' and p.status = 'confirmed'), 0) as balance_confirmed,
       exists (select 1 from public.payments p where p.order_id = o.id and p.status = 'awaiting_confirmation') as payment_awaiting,
       (o.status >= 'balance_paid'
         or exists (select 1 from public.payments p where p.order_id = o.id and p.type = 'balance' and p.status = 'confirmed'))
         as balance_ok,
       (select count(*) from public.imei_master i where i.order_id = o.id)::int as imei_count,
       case o.delivery_setup
         when 'client_label' then exists (select 1 from public.files f
                                           where f.owner_table = 'orders' and f.owner_id = o.id and f.kind = 'LABEL'
                                             and f.archived_at is null)
         else coalesce(o.courier, '') <> '' end as label_ok,
       o.deposit_with_intermediary
  from public.orders o join public.accounts a on a.id = o.account_id;
