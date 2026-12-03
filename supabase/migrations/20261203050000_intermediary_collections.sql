-- Money collected by an intermediary (Atreyi's feedback; rules by Gabriel, Dec 3 2026).
-- The client pays the intermediary (Barry Trading, Global Connect, PGS Megastore, Galimix…), often in EUR; the intermediary
-- pays HKR later in USD, usually in one settlement (e.g. the deposit it held + the balance).
--   * "Collected by intermediary" = the intermediary has the money, HKR has NOT received it. It never counts as received
--     (Received / Still due / to collect stay on real payments).
--   * A confirmed DEPOSIT collected by the intermediary counts as the deposit for the status: the order may be Deposit paid.
--   * A BALANCE collected by the intermediary does NOT allow Balance paid / shipping: goods leave only when the USD reach HK.
--   * Our invoice is in USD and must be paid in full in USD, whatever rate or fees the intermediary has; the EUR amount and the
--     rate the intermediary gives are a reference only. If the settlement is short, the intermediary owes the difference.
--   * The settlement is a normal payment with "paid by" = the intermediary; when an admin confirms it, the confirmed
--     collections of that order and intermediary are marked as settled by it (counted once).

create table public.intermediary_collections (
  id                 uuid primary key default gen_random_uuid(),
  order_id           uuid not null references public.orders (id) on delete cascade,
  account_id         uuid not null references public.accounts (id) on delete cascade,
  intermediary_id    uuid not null references public.intermediaries (id),
  type               public.payment_type not null default 'deposit',
  amount_usd         numeric(12, 2) not null check (amount_usd > 0),     -- the part of OUR USD invoice it covers
  original_currency  text not null default 'EUR' check (original_currency in ('EUR', 'GBP', 'USD')),
  original_amount    numeric(12, 2) check (original_amount is null or original_amount > 0),
  fx_rate            numeric(12, 6) check (fx_rate is null or fx_rate > 0),  -- USD per 1 unit, as given by the intermediary
  fx_date            date,
  fx_source          text,
  collected_on       date,                                               -- when the client paid the intermediary (null = not known)
  reference          text,
  proof_file_id      uuid references public.files (id) on delete set null,
  notes              text,
  status             public.payment_status not null default 'awaiting_confirmation',
  confirmed_by       uuid,
  confirmed_at       timestamptz,
  settled_payment_id uuid references public.payments (id) on delete set null,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now()
);
create index intermediary_collections_order_idx on public.intermediary_collections (order_id);
create index intermediary_collections_status_idx on public.intermediary_collections (status);
select public.setup_table('public.intermediary_collections');

create policy intermediary_collections_read on public.intermediary_collections
  for select to authenticated using (public.has_account_access(account_id));
create policy intermediary_collections_insert on public.intermediary_collections
  for insert to authenticated
  with check (exists (select 1 from public.orders o where o.id = order_id and public.has_account_access(o.account_id)));
create policy intermediary_collections_admin_update on public.intermediary_collections
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy intermediary_collections_admin_delete on public.intermediary_collections
  for delete to authenticated using ((select public.is_admin()));

-- the settlement: who paid HKR (null = the client, directly)
alter table public.payments add column if not exists paid_by_intermediary_id uuid references public.intermediaries (id);
comment on column public.payments.paid_by_intermediary_id is
  'Paid by an intermediary (Dec 3 2026): a balance expects everything still due to HKR; confirming it settles the collections';

create function public.collections_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select o.account_id into new.account_id from public.orders o where o.id = new.order_id;
  if tg_op = 'INSERT' then
    new.status := 'awaiting_confirmation'; new.confirmed_by := null; new.confirmed_at := null; new.settled_payment_id := null;
  elsif new.status is distinct from old.status then
    if not public.is_admin() and (select auth.uid()) is not null then
      raise exception 'Only an admin confirms what an intermediary collected.' using errcode = '42501';
    end if;
    if new.status = 'confirmed' then new.confirmed_by := auth.uid(); new.confirmed_at := now();
    else new.confirmed_by := null; new.confirmed_at := null; end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.collections_before_write() from public, anon, authenticated;
create trigger collections_before_write
  before insert or update on public.intermediary_collections
  for each row execute function public.collections_before_write();

create function public.collections_after_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare o record; u record; v_im text;
begin
  select ord.id, ord.number, ord.status, a.code into o
    from public.orders ord join public.accounts a on a.id = ord.account_id where ord.id = new.order_id;
  select name into v_im from public.intermediaries where id = new.intermediary_id;
  if tg_op = 'INSERT' then
    insert into public.order_events (order_id, account_id, kind, body, file_id, user_id)
    values (new.order_id, new.account_id, 'payment',
            initcap(new.type::text) || ' collected by ' || v_im || ' (not received by HKR): USD ' || to_char(new.amount_usd, 'FM999,999,990.00')
              || coalesce(' · ' || new.original_currency || ' ' || to_char(new.original_amount, 'FM999,999,990.00'), '')
              || coalesce(' @ ' || new.fx_rate::text, '') || ' · awaiting confirmation',
            new.proof_file_id, auth.uid());
    for u in select p.user_id from public.profiles p where p.active and p.role = 'admin' loop
      perform public.notify_upsert(u.user_id, 'payment_to_confirm', 'Payment to confirm: ' || o.code || ' ' || o.number,
        initcap(new.type::text) || ' collected by ' || v_im || ' USD ' || to_char(new.amount_usd, 'FM999,999,990.00'),
        '/orders/' || new.order_id);
    end loop;
  elsif new.status is distinct from old.status and new.status = 'confirmed' then
    insert into public.order_events (order_id, account_id, kind, body, user_id)
    values (new.order_id, new.account_id, 'payment',
            initcap(new.type::text) || ' collected by ' || v_im || ' confirmed: USD ' || to_char(new.amount_usd, 'FM999,999,990.00')
              || ' (held by the intermediary, not received by HKR)', auth.uid());
    -- the deposit is paid (to the intermediary): the order may move on; a balance never does (goods wait for the USD)
    if new.type = 'deposit' and o.status = 'invoiced' then
      update public.orders set status = 'deposit_paid' where id = new.order_id;
    end if;
  end if;
  return null;
end;
$$;
revoke execute on function public.collections_after_write() from public, anon, authenticated;
create trigger collections_after_write
  after insert or update on public.intermediary_collections
  for each row execute function public.collections_after_write();

-- balance settlement from an intermediary: expected = everything still due to HKR on the order (the deposit it held + the
-- balance); a deposit from an intermediary keeps the normal expected deposit. Runs after payments_before_write (name order).
create function public.payments_settlement_expected()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_total numeric; v_got numeric;
begin
  if new.paid_by_intermediary_id is null or new.type <> 'balance' then return new; end if;
  select o.total_usd into v_total from public.orders o where o.id = new.order_id;
  select coalesce(sum(p.amount), 0) into v_got from public.payments p
   where p.order_id = new.order_id and p.status = 'confirmed' and p.id is distinct from new.id;
  new.expected_amount := greatest(v_total - v_got, 0);
  new.difference := new.amount - new.expected_amount;
  if new.difference = 0 then new.difference_reason := 'none'; end if;
  return new;
end;
$$;
revoke execute on function public.payments_settlement_expected() from public, anon, authenticated;
create trigger payments_settlement_expected
  before insert on public.payments
  for each row execute function public.payments_settlement_expected();

create function public.payments_settle_collections()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.paid_by_intermediary_id is not null and new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    update public.intermediary_collections set settled_payment_id = new.id
     where order_id = new.order_id and intermediary_id = new.paid_by_intermediary_id
       and status = 'confirmed' and settled_payment_id is null;
  end if;
  return null;
end;
$$;
revoke execute on function public.payments_settle_collections() from public, anon, authenticated;
create trigger payments_settle_collections
  after update on public.payments
  for each row execute function public.payments_settle_collections();

-- Deposit paid: a deposit confirmed as collected by the intermediary counts (same function as 20261102020000, one condition added)
create or replace function public.orders_status_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin boolean := public.is_admin();
  v_steps text[] := enum_range(null::public.order_status)::text[];
  v_from int; v_to int;
  ov record;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  v_from := array_position(v_steps, old.status::text);
  v_to := array_position(v_steps, new.status::text);
  -- auth.uid() is null for system jobs (SQL editor, cron): no restriction
  if (select auth.uid()) is not null and not v_admin then
    if v_to <> v_from + 1 then
      raise exception 'Orders move one step at a time (% → %). Ask an admin to correct a status.',
        old.status, new.status using errcode = '23514';
    end if;
  end if;
  if v_to > v_from then
    select * into ov from public.order_overview where id = new.id;
    if new.status = 'deposit_paid' and ov.deposit_confirmed <= 0 and not new.deposit_with_intermediary and not v_admin
       and not exists (select 1 from public.intermediary_collections c
                        where c.order_id = new.id and c.type = 'deposit' and c.status = 'confirmed') then
      raise exception 'Deposit paid needs a deposit confirmed by an admin.' using errcode = '23514';
    end if;
    if new.status = 'balance_paid' and ov.balance_confirmed <= 0 and not v_admin then
      raise exception 'Balance paid needs a balance confirmed by an admin.' using errcode = '23514';
    end if;
    if new.status = 'shipped' then
      if not ov.balance_ok then
        raise exception 'Not clear to ship: the balance is not confirmed.' using errcode = '23514';
      end if;
      if ov.imei_count = 0 then
        raise exception 'Not clear to ship: load the IMEI file first.' using errcode = '23514';
      end if;
      if not ov.label_ok then
        raise exception 'Not clear to ship: upload the client label or enter the courier booking.' using errcode = '23514';
      end if;
      if coalesce(new.tracking, '') = '' then
        raise exception 'Enter the AWB / tracking number before marking Shipped.' using errcode = '23514';
      end if;
      new.ship_date := coalesce(new.ship_date, current_date);
    end if;
    if new.status = 'delivered' then
      new.delivered_date := coalesce(new.delivered_date, current_date);
    end if;
  end if;
  return new;
end;
$$;

-- an order reaching Invoiced with a deposit already confirmed — received, or collected by the intermediary — moves on
create or replace function public.orders_deposit_paid_auto()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'invoiced'
     and (exists (select 1 from public.payments p
                   where p.order_id = new.id and p.type = 'deposit' and p.status = 'confirmed' and p.amount > 0)
          or exists (select 1 from public.intermediary_collections c
                      where c.order_id = new.id and c.type = 'deposit' and c.status = 'confirmed')) then
    update public.orders set status = 'deposit_paid' where id = new.id and status = 'invoiced';
  end if;
  return null;
end;
$$;
