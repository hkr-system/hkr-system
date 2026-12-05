-- Lead price lists (Gabriel, Dec 4 2026): a text block printed right after the "Date … · Grade A+++ · USD · FOB Hong Kong" line
-- of the Text and WhatsApp outputs ("New Grade", battery health, new battery price, warranty…), one per brand.
-- Edited by the admin in Price lists → Lead price list; read by whoever downloads the list (not confidential).
-- The real wording (with its prices) is typed in the app, not in this public repo.
insert into public.settings (key, category, label, value, confidential, sort_order, description) values
  ('lead_list_intro', 'engine', 'Lead price list: text after the header', '{"iphone": "", "samsung": ""}'::jsonb, false, 181,
   'Printed after the date / terms line of the lead list (Text and WhatsApp), per brand. Empty = nothing.')
on conflict (key) do nothing;
