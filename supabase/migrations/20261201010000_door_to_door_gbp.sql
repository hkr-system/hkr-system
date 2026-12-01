-- Door to door in GBP for the UK (Gabriel, Dec 1 2026). A company's door-to-door set-up (intermediaries.d2d) now says its
-- currency: {"currency": "EUR" | "GBP", ...}; every fee in it (brackets, fixed, shipping, small orders, per shipment) is in that
-- currency and the rate is official <currency>→USD − spread. Set-ups without "currency" stay EUR (nothing to migrate in d2d).
-- Each "Mark as sent" of a door-to-door list now records the currency the client got. Non-destructive: adds a column.

comment on column public.intermediaries.d2d is 'Door-to-door pricing set-up: {enabled, currency EUR|GBP (missing = EUR), brackets:[{up_to,eur}], fixed_eur, ship_amount, ship_currency, small_under, small_eur, shipment_eur, fx_spread}; amounts in "currency". Admin only.';

alter table public.price_list_sends
  add column if not exists d2d_currency text check (d2d_currency is null or d2d_currency in ('EUR', 'GBP'));
comment on column public.price_list_sends.d2d_currency is 'Door-to-door sends: the currency of the prices sent (EUR, or GBP for the UK). Null for USD sends.';

-- every door-to-door send before today was in EUR
update public.price_list_sends set d2d_currency = 'EUR' where variant = 'd2d' and d2d_currency is null;

-- rates to USD: EUR ≈ 1.1, GBP ≈ 1.3 (the old check fx_rate > 0 already allows it)
