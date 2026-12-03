-- Payment value date (Atreyi's feedback, Gabriel Dec 3 2026): the bank value date is often unknown when the proof is
-- recorded. It is no longer filled with today's date: empty = "Not verified yet". The day it was recorded is created_at.
alter table public.payments alter column received_at drop not null;
alter table public.payments alter column received_at drop default;
comment on column public.payments.received_at is
  'Bank value date as verified on the statement; null = not verified yet (the recording day is created_at). Admin sets it when confirming.';
