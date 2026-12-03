-- Historical orders (Atreyi's feedback; Gabriel Dec 3 2026).
-- An order imported from an old invoice was linked to the client's CURRENT list (an earlier Rinato order showed a later list).
-- Now an order marked "Historical":
--   * is not linked to any client price list (its invoice prices never change);
--   * gets, per line, the base price of the BASE list in force on the order date (same brand); none → "no data";
--   * may have each line's base price corrected by hand by the admin, the account specialist or the bd of that account
--     (lists change 2–3 times a month, so the list really used is often unknown). Every correction is logged: who, when,
--     before → after, why. Only the admin still sees cost, margin and totals (orders_finance stays admin only).
-- Imported "Closed — already paid" orders are historical (and those already in the system are marked now).

alter table public.orders add column if not exists historical boolean not null default false;
comment on column public.orders.historical is 'Sale from before the system (imported): no client list link; base price per line from the base in force on the order date, correctable with a log';
grant update (historical) on public.orders to authenticated;

alter table public.order_lines_finance
  add column if not exists base_source text check (base_source in ('list', 'base_at_date', 'typed')),
  add column if not exists base_list_id uuid references public.price_lists (id) on delete set null;
comment on column public.order_lines_finance.base_source is 'list = from the client list linked; base_at_date = base list in force on the order date; typed = corrected by hand (see base_price_changes)';

create table public.base_price_changes (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders (id) on delete cascade,
  account_id     uuid not null references public.accounts (id) on delete cascade,
  order_line_id  uuid references public.order_lines (id) on delete set null,
  line_label     text not null,
  before_usd     numeric(12, 2),
  after_usd      numeric(12, 2),
  reason         text not null check (length(btrim(reason)) > 0),
  user_id        uuid,
  created_at     timestamptz not null default now(),
  created_by     uuid,
  updated_at     timestamptz not null default now()
);
create index base_price_changes_order_idx on public.base_price_changes (order_id, created_at);
select public.setup_table('public.base_price_changes');
-- readable with the order (base prices of HISTORICAL orders only — Gabriel's decision); written only by the function below
create policy base_price_changes_read on public.base_price_changes
  for select to authenticated using (public.has_account_access(account_id));

-- the base list (same brand) in force on a date: newest approved/superseded base with valid_from <= the date
create or replace function public.base_list_at(p_brand public.product_brand, p_date date)
returns uuid language sql stable security definer set search_path = '' as $$
  select l.id from public.price_lists l
   where l.account_id is null and l.brand = p_brand and l.status in ('approved', 'superseded') and l.valid_from <= p_date
   order by l.valid_from desc, l.version desc limit 1;
$$;
revoke all on function public.base_list_at(public.product_brand, date) from public, anon, authenticated;

-- fills the base price of every line of a historical order that was not typed by hand
create or replace function public.order_historical_bases(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r record; v_list uuid; v_price numeric; v_date date;
begin
  select order_date into v_date from public.orders where id = p_order and historical;
  if v_date is null then return; end if;
  for r in select l.id, l.model, l.storage_gb, f.base_source
             from public.order_lines l left join public.order_lines_finance f on f.order_line_id = l.id
            where l.order_id = p_order loop
    continue when r.base_source = 'typed';
    v_list := public.base_list_at(public.brand_of(r.model)::public.product_brand, v_date);
    v_price := null;
    if v_list is not null then
      select b.price_usd into v_price from public.price_list_rows b
       where b.price_list_id = v_list and b.model = r.model and b.storage_gb = r.storage_gb limit 1;
    end if;
    insert into public.order_lines_finance (order_line_id, base_price_usd, base_source, base_list_id)
    values (r.id, v_price, case when v_price is null then null else 'base_at_date' end, case when v_price is null then null else v_list end)
    on conflict (order_line_id) do update
      set base_price_usd = excluded.base_price_usd, base_source = excluded.base_source, base_list_id = excluded.base_list_id;
  end loop;
end $$;
revoke all on function public.order_historical_bases(uuid) from public, anon, authenticated;

-- marking an order historical: unlink the lines from the client list (prices stay) and take the base of its date
create or replace function public.orders_historical_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.historical and not coalesce(old.historical, false) then
    update public.order_lines set price_list_row_id = null where order_id = new.id and price_list_row_id is not null;
    perform public.order_historical_bases(new.id);
    insert into public.order_events (order_id, account_id, kind, body, user_id)
    values (new.id, new.account_id, 'note', 'Marked as historical: no client price list; base prices of the base list in force on the order date', auth.uid());
  elsif new.historical and new.order_date is distinct from old.order_date then
    perform public.order_historical_bases(new.id);
  end if;
  return null;
end $$;
revoke execute on function public.orders_historical_after() from public, anon, authenticated;
create trigger orders_historical_after
  after update of historical, order_date on public.orders
  for each row execute function public.orders_historical_after();

-- a historical order never links a line to a client list, even when the order form sends one
create or replace function public.order_lines_historical_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.price_list_row_id is not null and exists (select 1 from public.orders o where o.id = new.order_id and o.historical) then
    new.price_list_row_id := null;
  end if;
  return new;
end $$;
revoke execute on function public.order_lines_historical_guard() from public, anon, authenticated;
-- the name sorts before order_lines_price_source so the source is worked out on the unlinked line
create trigger order_lines_a_historical_guard
  before insert or update of price_list_row_id on public.order_lines
  for each row execute function public.order_lines_historical_guard();

create or replace function public.order_lines_historical_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.orders o where o.id = new.order_id and o.historical) then
    perform public.order_historical_bases(new.order_id);
  end if;
  return null;
end $$;
revoke execute on function public.order_lines_historical_after() from public, anon, authenticated;
create trigger order_lines_historical_after
  after insert or update of model, storage_gb on public.order_lines
  for each row execute function public.order_lines_historical_after();

-- base prices of a historical order for whoever sees the order (the specialist and the bd too); never margin or totals
create or replace function public.historical_base_prices(p_order uuid)
returns table (order_line_id uuid, model text, storage_gb int, qty int, unit_price_usd numeric, base_price_usd numeric,
               base_source text, base_version int, base_valid_from date)
language sql stable security definer set search_path = '' as $$
  select l.id, l.model, l.storage_gb, l.qty, l.unit_price_usd, f.base_price_usd, f.base_source, b.version, b.valid_from
    from public.orders o
    join public.order_lines l on l.order_id = o.id
    left join public.order_lines_finance f on f.order_line_id = l.id
    left join public.price_lists b on b.id = f.base_list_id
   where o.id = p_order and o.historical and public.is_staff() and public.has_account_access(o.account_id)
   order by l.sort_order;
$$;
revoke all on function public.historical_base_prices(uuid) from public, anon;
grant execute on function public.historical_base_prices(uuid) to authenticated;

create or replace function public.historical_set_base(p_line uuid, p_price numeric, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare l record; v_before numeric; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select ln.id, ln.order_id, ln.model, ln.storage_gb, o.account_id, o.historical into l
    from public.order_lines ln join public.orders o on o.id = ln.order_id where ln.id = p_line;
  if l.id is null or not public.is_staff() or not public.has_account_access(l.account_id) then
    raise exception 'You do not have access to this order.' using errcode = '42501';
  end if;
  if not l.historical then
    raise exception 'Base prices are corrected by hand only on historical orders.' using errcode = '23514';
  end if;
  if p_price is not null and p_price < 0 then raise exception 'The base price cannot be negative.' using errcode = '22023'; end if;
  if v_reason is null then raise exception 'Write why the base price changes.' using errcode = '22023'; end if;
  select base_price_usd into v_before from public.order_lines_finance where order_line_id = p_line;
  if v_before is not distinct from round(p_price, 2) then return; end if;
  insert into public.order_lines_finance (order_line_id, base_price_usd, base_source, base_list_id)
  values (p_line, round(p_price, 2), 'typed', null)
  on conflict (order_line_id) do update set base_price_usd = excluded.base_price_usd, base_source = 'typed', base_list_id = null;
  insert into public.base_price_changes (order_id, account_id, order_line_id, line_label, before_usd, after_usd, reason, user_id)
  values (l.order_id, l.account_id, p_line, l.model || ' ' || l.storage_gb || 'GB', v_before, round(p_price, 2), v_reason, auth.uid());
end $$;
revoke all on function public.historical_set_base(uuid, numeric, text) from public, anon;
grant execute on function public.historical_set_base(uuid, numeric, text) to authenticated;

-- orders imported as "Closed — already paid" (note written by the importer) are historical
update public.orders o set historical = true
 where not o.historical
   and exists (select 1 from public.payments p where p.order_id = o.id and p.notes like 'Paid before the system%');

-- only the admin or the account specialist marks / unmarks an order as historical
create or replace function public.orders_historical_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.historical is distinct from old.historical and (select auth.uid()) is not null
     and not (public.is_admin() or public.current_app_role() = 'account_specialist') then
    raise exception 'Only an admin or the account specialist marks an order as historical.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.orders_historical_guard() from public, anon, authenticated;
create trigger orders_historical_guard
  before update of historical on public.orders
  for each row execute function public.orders_historical_guard();
