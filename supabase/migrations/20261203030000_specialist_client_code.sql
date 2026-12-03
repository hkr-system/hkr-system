-- Client codes (Gabriel, Dec 3 2026: "access to correct client codes can be provided" to Atreyi): the admin AND the account
-- specialist may correct a client code; a bd user still cannot. Every change stays in the audit log (accounts has audit_row).
-- Invoices, credit notes and files already issued keep the number / name they were given.
create or replace function public.accounts_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.code is distinct from old.code
     and not (public.is_admin() or public.current_app_role() = 'account_specialist') then
    raise exception 'Only an admin or the account specialist can change a client code.' using errcode = '42501';
  end if;
  return new;
end;
$$;
