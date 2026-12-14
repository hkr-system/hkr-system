# HKR System — instructions for Claude

Read this file and the brief section for the current phase at the start of every session.
Also read `AGENTS.md` (Next.js 16 notes: this Next.js differs from older training data — check
`node_modules/next/dist/docs/` before using an API).

## Project instructions (from the brief §5)

You are building the internal operations platform of HK Refurbished Stock (HKR), a Hong Kong B2B
wholesaler of Grade A+++ refurbished iPhones sold to resellers in Europe, Latin America and the US.
Gabriel is Director of Business Development. He is not a developer: explain every technical step in
plain words, one step at a time, and say exactly what to click or paste.

**Source of truth**
- The build brief ("HKR Internal System — Build Brief and Session Prompts") and the SOP
  (HKR_SOP_Account_Specialist_v1.5.docx) are in project knowledge. Business rules come from there.
  If they disagree, ask Gabriel.
- Never invent business rules, prices, fees or statuses. If something is missing, ask one precise question.

**Stack (do not change without asking)**
- Next.js (App Router, TypeScript), Tailwind, shadcn/ui.
- Supabase: Postgres, Auth, Row Level Security, Storage, Edge Functions, Realtime.
- Vercel for hosting. GitHub for the repo. Brevo for email. Meta WhatsApp Cloud API, called directly (no Wati, no BSP).
- Prefer boring, well-documented libraries. No extra paid services without asking.

**Way of working**
- One phase per session, in the order of the brief (§10).
- First propose a short plan (tables, screens, checks) as a compact markdown block of at most 40 lines;
  wait for Gabriel's OK, then implement.
- You do not see the planning conversations; the brief is the only shared context. If something is
  ambiguous, stop and ask one precise question and wait. Never guess a business rule.
- Security first: every table has RLS; roles are admin, bd, account_specialist; confidential finance
  fields (cost, margin, profit, engine parameters, company totals) are admin-only at the database
  level, not only hidden in the UI.
- Never run destructive migrations or delete data without asking. Never commit secrets; use
  environment variables and give only their names.
- Seed realistic demo data for every phase.
- Finish every phase with: a "How to verify" list for the browser, the updated CLAUDE.md, and a git
  commit per feature.
- UI language: English. Money: USD, with EUR shown where the EU partner invoice exists. Dates stored
  in UTC, shown in Hong Kong time and El Salvador time where it matters.
- Keep screens simple: tables with filters, a detail page per record, a status with a clear next
  action. Users are an account specialist, a BD manager and Gabriel — not engineers.

## Phase status

| Phase | Status |
| --- | --- |
| 0 Foundation | Built (Oct 2026): auth, roles, RLS helpers, audit log, settings, app shell, demo seed |
| 1 Leads | Built (Oct 2026): leads, My day, list, detail + timeline, Kanban, /apply form, importer, scoring settings, Brevo sync (inactive until BREVO_API_KEY) |
| 2 WhatsApp | Built (Oct 2026): webhook Edge Function, inbox (realtime, 24h window, templates, files, assignment), templates sync, numbers admin, broadcasts (bd drafts / admin approves, throttled worker), notifications, leads overview dashboard, collapsible menu, resizable columns |
| Brand + /apply landing | Built (Oct 27 2026): HKR brand tokens and fonts on every screen, logo, /settings/brand check page, /apply rebuilt as a conversion landing (3-step form, thank-you page), Leads → "Share form" |
| 3 Accounts, orders, payments | Built (Oct 27 2026): accounts + wizard, contacts, orders, payments, shipping checklist + IMEI master, files. Invoices (PDF + xlsx, Draft → Approved → Sent) built Oct 30 2026; Excel invoice import Nov 9; credit notes on the order Nov 17 |
| Go-live pack (Oct 30 2026, part of Phase 7) | Settings → Users (roles), SKUs (add), Invoices (issuer), Go-live checklist (/settings/go-live); weekly backup cron; supabase/manual/delete_demo_data.sql |
| Dashboards (pulled forward, Oct 27 2026) | Sales dashboard (/sales), Accounts overview with health (/accounts), Finance (/finance: goals, history, projection), red counters in the menu |
| 4 RMAs + client portal | Built (Oct 27 2026), live Oct 28 (migration + demo seeds on hosted): RMAs (IMEI check, evidence, approval, 1 % cap), xlsx form import, EU Friday batches (Excel + email), credit notes (PDF/xlsx), defect analytics, client portal /portal (EN/ES) |
| Sales KPIs + sales mix (Oct 27 2026) | Orders made/paid/pending, to collect, processing time, cash cycle, average order (also per account); /sales/mix |
| 6 Price lists — Part A | Built (Nov 2 2026): base list (upload/edit, versions), engine per account (SOP ch. 5), draft → approve, 4 outputs, account tab, portal prices, order prices from the list; adjustable prices per row with colours + margin/markup, client price rules in fixed US$ (Nov 3); Samsung lists next to iPhone (Nov 4). Part B (weekly promotions, Haslet rotation) not started |
| 5 Dashboard, reports, queues | Built (Nov 3 2026): dashboard per role (§8 widgets + alerts), daily report (SOP P9, copy + 18:00 HK email), client updates (Thursday 3-line drafts EN/ES + RMA ask Tue/Wed), escalations "For the SD" (P8). Sales mix was pulled forward (Oct 27); promotion recommender waits for Phase 6B |
| Leads → Outreach (Dec 10 2026) | Built: work queues for one-by-one WhatsApp broadcasts / calls from the team's own WhatsApp (wa.me), lead status, contact history per lead, timed sessions, import of broadcast lists with their history; work screen v2 Dec 14 (Save stays on the lead, Previous / Next player, edit a saved record, Interested panel) |
| 7 | Not started (go-live pack pulled forward) |

## Folder layout

```
src/
  app/
    login/                 public sign-in page + server action
    (app)/                 everything behind login; layout.tsx = sidebar + header
      <module>/page.tsx    one folder per menu item (dashboard, accounts, orders, rmas,
                           price-lists, leads, whatsapp, settings)
    actions.ts             signOut
    apply/                 PUBLIC landing + 3-step qualification form (EN/ES): page.tsx (tracking src/ref/utm),
                           landing.tsx (sections), apply-form.tsx, thanks.tsx, texts.ts (all copy), actions.ts
    api/cron/              Vercel Cron routes (need Authorization: Bearer CRON_SECRET)
    (app)/leads/           Overview dashboard (page.tsx), my-day/, outreach/ (start + sessions; [id]/ = work screen or summary;
                           actions.ts), list/, [id]/, board/, new/, import/, actions.ts
    (app)/whatsapp/        inbox (page.tsx, ?c=<conversation>), broadcasts/, templates/, numbers/, actions.ts
    (app)/sales/           Sales dashboard (menu "Sales" = section key "orders"; order pages stay under /orders); mix/ = sales mix
    (app)/rmas/            list (page.tsx), [id]/, new/ (typed or xlsx form import), batches/ (EU Friday batch), credit-notes/ (list, [id], new),
                           analytics/ (admin), actions.ts
    portal/                CLIENT PORTAL (outside (app)): login/ (email link), auth/confirm (token-hash or code), (main)/ = layout +
                           home, orders/[id], rmas/ (list, [id] add evidence, new = request form), price-list, terms; actions.ts
    api/portal/            files/[id] (portal_files view) · orders/[id]/imeis (xlsx)
    api/credit-notes/[id]/[pdf|xlsx] · api/rmas/batches/[id]/[xlsx|label]
    (app)/price-lists/     overview (base card + client lists), base/ (upload/edit, admin), [id]/ (list detail: engine decision,
                           approve, remove rows, outputs), actions.ts · api/price-lists/[id]/[xlsx|pdf|txt|wa]
    (app)/dashboard/       Overview per role (page.tsx), report/ (daily report, admin + specialist), thursday/ ("Client updates":
                           Thursday queue + RMA ask queue), escalations/ ("For the SD", ?account=&order= prefill), actions.ts
    (app)/finance/         admin: monthly plan (goals company + per owner, history, projection), actions.ts
    (app)/accounts/        overview/health (page.tsx), list/, new/ (wizard P1), [id]/ (?tab=overview|contacts|orders|rmas|price-lists|files|edit), actions.ts
    (app)/orders/          list (attention filters, KPIs), new/, [id]/ (detail: next action, payments, shipping), [id]/edit/, actions.ts
    api/files/[id]         opens an account file with a 2-minute signed link (RLS-checked)
    api/wa/media/[id]      opens a message file (RLS-checked, cached in the private wa-media bucket)
    api/cron/wa-worker     every-minute worker (called by Supabase pg_cron → public.wa_worker_tick())
  components/
    ui/                    shadcn/ui components (generated; edit sparingly)
    leads/share-form-dialog.tsx  "Share form": /apply links per channel + owner, copy, QR (qrcode)
    shell/                 sidebar links, mobile menu, clocks, user menu
    no-access.tsx          "No access" page
    viz.tsx                StatTile, BarList, Funnel (single hue --viz-1, no chart library)
    shell/app-sidebar.tsx  collapsible + resizable left menu (cookie hkr_sidebar)
    ui/table.tsx           shadcn table + resizable columns for EVERY table (localStorage hkr-cols:*)
    coming-soon.tsx        PageHeader + placeholder for modules not built yet
  lib/
    supabase/              server.ts (Server Components/Actions), client.ts (browser),
                           proxy.ts (session refresh), env.ts
    auth.ts                getCurrentUser(), checkSection(), requireRole()  ← the only auth entry points
    nav.ts                 SECTIONS: menu items, which roles see them, read-only roles, phase
    roles.ts               AppRole type and labels
    supabase/admin.ts      secret-key client: ONLY for /apply, cron jobs and the Auth admin calls of portal invites (after an RLS check)
    leads/                 constants (stages, form options), countries (ISO + market), normalize,
                           scoring (pure, unit-tested), record (clean input → columns), import,
                           service (load settings/team), brevo-sync
    whatsapp/              graph (Meta API calls), templates ({{n}} filling, 24h window — unit-tested),
                           service (send text/template/file, conversations), broadcasts (segments),
                           automations (welcome template + hooks for Phases 3–5)
    orders/                constants (statuses, labels, next actions, file kinds, money), calc (totals = SQL order_recalc,
                           unit-tested), imei (Luhn parsing, unit-tested), service (terms, SKUs, assignments, form accounts)
    accounts/code.ts       client code AAA-CC-NNN suggestion (unit-tested)
    rmas/                  constants (statuses EN/ES, resolutions, fault categories), cutoff (Friday 12:00 Amsterdam), form-import
                           (RMA Request Form xlsx) — unit-tested; batch (loader), tabs
    documents/             credit-note (xlsx in the template grid + loader), credit-note-pdf (@react-pdf/renderer), rma-batch (Excel)
    portal/                texts (all portal copy EN/ES, SOP terms), session (getPortalContext: client account + language)
    price-lists/           engine (SOP ch. 5, pure, unit-tested with the SOP worked examples), models (iPhonePrices names →
                           "iPhone 15 Pro Max", sheet reader), outputs (+ outputs-pdf), service (params rpc, rows, approved prices)
    sales/                 series (day/week/month buckets), projection (suggestion), health (account health) —
                           all unit-tested; load (sales_orders rpc, periods); tabs (tab bars)
    dashboard/             dates (HK week, dd-mmm, reportDue), report (SOP P9 text), updates (Thursday + RMA ask drafts EN/ES,
                           queues), alerts, escalations (topics, P8 rule, §3.5 message) — all unit-tested; load (loadOps: one
                           Promise.all for dashboard/report/queues), daily-email (called by the wa-worker tick), tabs
    section-badges.ts      red counters per menu item (live counts of pending work)
    files.ts               account-files bucket, SOP file names ([code]_ORD-NN_[KIND])
    notify.ts              in-app notifications + Brevo email (lead Qualified)
    brevo.ts               Brevo REST client (no-op without BREVO_API_KEY)
    format.ts              dates in the viewer's time zone
  proxy.ts                 Next.js 16 "proxy" (formerly middleware): logged-out → /login
  types/database.ts        generated Supabase types (npm run db:types) — do not edit by hand
supabase/
  functions/whatsapp-webhook/  Meta webhook (Deno, no imports; deployed via dashboard editor, Verify JWT OFF)
  migrations/              one SQL file per change, never edited after it ran on the hosted project
  seed.sql                 demo data (safe on hosted project, no passwords)
  seed_phase3_history.sql  ~36 closed demo orders over 11 months for the dashboards (safe on hosted)
  seed_phase6.sql          demo base list with INVENTED prices + AMS approved list + BER draft (local; not needed on hosted)
  seed_phase6_samsung.sql  demo Samsung base (INVENTED prices) + AMS approved Samsung list (local; not needed on hosted)
  seed_phase4.sql          3 demo RMAs, 1 open Global Connect batch, 2 credit notes, demo payments for history orders (safe on hosted)
  seed_local_portal.sql    LOCAL ONLY: client logins daan@example.com (AMS-NL-901, EN) and carlos@example.com (MEX-MX-903, ES)
  templates/magic_link.html  portal sign-in email (token-hash link: works on any device) — paste it in the hosted project too
  seed_phase5.sql          demo client updates (balance reminder, last week's Thursday update) + 2 escalations, demo accounts only (safe on hosted)
  seed_phase3.sql          Phase 3 demo accounts (codes 9xx, is_demo) + 12 orders, payments, IMEIs (safe on hosted)
  seed_local_users.sql     LOCAL ONLY: creates demo Auth users with password LocalDemo-2026!
  manual/delete_demo_data.sql  run ONCE by hand on hosted (SQL Editor) before real data: deletes demo accounts/leads/numbers
  tests/database/          pgTAP tests (npm run test:db)
tests/e2e/roles.cjs        browser test per role (npm run test:e2e)
fixtures/                  (from Phase 3) real templates and sample files given by Gabriel
```

## Database conventions (must follow in every migration)

- Every new table: columns `created_at timestamptz`, `created_by uuid`, `updated_at timestamptz`,
  then `select public.setup_table('public.<table>');` (or `setup_table('public.<t>', '<pk column>')`
  when the key is not `id`). That turns on RLS and adds the `stamp_row` and `audit_row` triggers.
- Write explicit policies per action (select / insert / update / delete) with the helpers:
  - `public.is_staff()` — active user with any role
  - `public.is_admin()`
  - `public.can_see_finance()` — admin only today
  - `public.has_account_access(account_id)` — admin + account_specialist: all accounts; bd: accounts
    where they are `owner` in `account_assignments`
  - wrap helper calls as `(select public.is_admin())` in policies for performance.
- `anon` (logged-out) gets no table access. Public features (Phase 1 /apply form) go through server
  code with `SUPABASE_SECRET_KEY`, never through direct anon grants.
- **Confidential finance fields live in separate `<table>_finance` tables** (e.g. `orders_finance`
  with `order_id` PK, `base_cost_usd`, `margin_pct`), whose RLS is `can_see_finance()`. Never put
  cost/margin columns on a table other roles can read. Confidential settings use
  `settings.confidential = true`.
- `audit_log` is append-only (a trigger blocks update/delete/truncate); only admin reads it.
- After a migration, `select * from public.security_check();` must return zero rows (it lists tables
  without RLS, stamp/audit triggers, or with anon grants). The pgTAP test checks this too.
- Never edit a migration that already ran on the hosted project; add a new one.
- After changing the schema run `npm run db:types` and commit `src/types/database.ts`.

## App conventions

- Every page under `(app)` starts with `const access = await checkSection("<key>")` and returns
  `<NoAccess />` when not allowed. Server Actions start with `await requireRole([...])`.
  UI checks are convenience only; RLS is the real guard.
- Menu visibility and read-only roles are defined once in `src/lib/nav.ts`.
- Cache Components is OFF (`next.config.ts`): every page is per-user and rendered on request.
- Speed (Gabriel, Oct 28 2026): `(app)/loading.tsx` and `portal/(main)/loading.tsx` show a skeleton the instant a link is
  clicked; menu counters and the bell stream in (`components/shell/streamed.tsx`, inside <Suspense>) so a page never waits
  for them. In pages, start every independent query in ONE `Promise.all` (no await chains). Vercel functions run in iad1,
  next to Supabase (East US).
- Times: store UTC; display Hong Kong (`Asia/Hong_Kong`) and El Salvador (`America/El_Salvador`).

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | install dependencies |
| `npm run dev` | app on http://localhost:3000 (needs `.env.local`, see `.env.example`) |
| `npm run build` / `npm start` | production build / run it |
| `npm run lint` · `npm run typecheck` | code checks |
| `npm run db:start` · `npm run db:stop` | local Supabase in Docker |
| `npm run db:reset` | rebuild local database from migrations + seeds |
| `npm run db:types` | regenerate `src/types/database.ts` from the local database |
| `npm run test:db` | pgTAP security tests |
| `npm test` | unit tests (vitest: scoring, countries, phones, WhatsApp pricing…) |
| `npm run test:e2e` | browser test per role (app running on :3000 against local Supabase) |
| `node tests/e2e/leads.cjs` | Phase 1 browser test (run right after `npm run db:reset`; it changes data) |
| `node tests/e2e/dashboards.cjs` | Sales / Accounts / Finance dashboards per role (after db:reset) |
| `node tests/e2e/rmas.cjs` | Phase 4 + portal browser test (after db:reset): RMAs, credit note PDF, batch, portal login by link, RMA request on a phone |
| `node tests/e2e/orders.cjs` | Phase 3 browser test (after db:reset; uploads files to local storage) |
| `node tests/e2e/price-adjust.cjs` | Adjustable client prices (after db:reset): colours, specialist floor rule, admin margin/markup |
| `node tests/e2e/price-rules.cjs` | Client price rules (after db:reset): remember, account rules, new list = base + rule |
| `node tests/e2e/magic-cancel.cjs` | Magic invoice creator: order sheet with model headings, Cancel restores the lines (read-only) |
| `node tests/e2e/invoice-import.cjs` | Import an Excel invoice (after db:reset): specialist as Invoiced, admin as Closed — already paid, wrong total blocked |
| `node tests/e2e/intermediaries.cjs` | Intermediaries (after db:reset): Settings add/edit/remove, "+ New intermediary…" on the order form, specialist view |
| `node tests/e2e/order-charges.cjs` | Units, shipping per unit/total, charges + discount, Mixed payment with a USDT fee loss (after db:reset) |
| `node tests/e2e/samsung.cjs` | Samsung lists (after db:reset): Samsung base upload, client Samsung list, both lists on account/order/portal |
| `node tests/e2e/price-lists.cjs` | Price lists browser test (after db:reset): base upload, prepare/approve, outputs, roles, order prices |
| `node tests/e2e/order-board.cjs` | Orders board browser test (after db:reset): stages, alerts, bd scope, phone width |
| `node tests/e2e/order-delete.cjs` | Delete an order (after db:reset): specialist none, blockers shown, admin deletes by typing the number |
| `node tests/e2e/price-history.cjs` | Price list history + Mark as sent (after db:reset): account tab, History ★ and filters, order versions warning |
| `node tests/e2e/user-modules.cjs` | Modules per user (after db:reset): untick Leads + WhatsApp for Atreyi → menu, pages, tiles hidden; tick back |
| `node tests/e2e/list-states.cjs` | Client price lists up to date (after db:reset): dashboard card, state filter, Mark as sent → Up to date, roles |
| `node tests/e2e/lead-list.cjs` | Lead price list (after db:reset): admin % behind the pencil, base × %, USD / EUR door to door, bd without the %, specialist none |
| `node tests/e2e/offers.cjs` | WhatsApp → Offers (after db:reset): top-3 drops ticked, EU EUR door to door, US base + $, copy, roles |
| `node tests/e2e/door-to-door.cjs` | Door-to-door EUR lists (after db:reset): set-up in Settings, EU list in EUR without the company name, Mark as sent, LATAM none |
| `node tests/e2e/invoices.cjs` | Invoices browser test (after db:reset): issuer settings, draft, approve, sent files, reopen, roles |
| `node tests/e2e/dashboard.cjs` | Phase 5 browser test (after db:reset): dashboard per role, daily report + reminders, Thursday/RMA ask queues, escalations |
| `node tests/e2e/feedback.cjs` | Atreyi's feedback (after db:reset): value date, files rename/replace/archive, corrections, intermediary collections, historical bases, client code |
| `node tests/e2e/outreach.cjs` | Leads → Outreach (after db:reset; makes its own 40 demo leads; needs `npm i --no-save playwright`): queue, work screen v2 (Save stays, Enter in the note, Previous / Next, edit keeps the contact time, Interested panel, unsaved changes ask), summary, 72-hour rule, undo, two users, lead page, hidden Not interested list, import with history, roles |
| `node tests/e2e/whatsapp.cjs` | Phase 2 browser test (after db:reset, with `npx supabase functions serve --env-file supabase/functions/.env`) |

Docker in Claude's cloud workspace: start it with `dockerd > /tmp/dockerd.log 2>&1 &` before `db:start`.

## Environments and secrets

Environment variable names (values only in Vercel / `.env.local`, never in git or chat):
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — used now
- `SUPABASE_SECRET_KEY` — server only: /apply form and cron jobs (form shows "not available" without it)
- `BREVO_API_KEY` — Brevo sync; everything Brevo is skipped while it is empty
- `CRON_SECRET` — long random text; Vercel sends it to /api/cron/* (nightly 03:00 UTC) and Supabase cron
  sends it to /api/cron/wa-worker every minute: the SAME value must be stored in Supabase Vault as `cron_secret`
- `WHATSAPP_ACCESS_TOKEN` — Meta system-user token (temporary test token while testing); nothing is sent without it
- `WHATSAPP_WABA_ID` — WhatsApp Business Account id (from Meta → WhatsApp → API setup)
- Supabase Edge Function secrets (not Vercel): `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`
- This repo is PUBLIC: never write phone numbers, people's details, account ids or tokens in it.

Hosted: Supabase project `hkr-system` (East US, ref `vsaumxeuraxmmfyremus`), Vercel project `hkr-system`
in team "Hk Refurbished Stock" (Hobby plan), production URL https://hkr-system.vercel.app, linked to
GitHub `hkr-system/hkr-system` (push to `main` deploys). Vercel env set: Supabase URL + publishable key, `SUPABASE_SECRET_KEY`, `CRON_SECRET` (new value Oct 27 2026, same as Vault `cron_secret`), `WHATSAPP_ACCESS_TOKEN` (60-day user token made Oct 27 2026 in Graph API Explorer → expires ~late Dec 2026; replace with the permanent system-user token `hkr-system` once another portfolio admin approves the request), `WHATSAPP_WABA_ID` (the PRODUCTION WhatsApp account "HK Refurbished Stock", not Meta's test account); `BREVO_API_KEY` pending. Edge Function `whatsapp-webhook` deployed (Verify JWT OFF) with secrets `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`. Migrations are applied to the hosted project by Gabriel pasting the file
into Supabase → SQL Editor → Run (until the Supabase CLI is linked).

Demo users (hosted: created by hand in Authentication → Users with Auto Confirm; roles set by seed.sql):
gabriel.demo@ (admin), yessica.demo@ (bd), arslan.demo@ (bd, no accounts), atreyi.demo@
(account_specialist) — all `@hk-refurbished-stock.com`.

## Brand (decided by Gabriel, Oct 27 2026)

- Tokens in `src/app/globals.css` (`--hkr-*`, also Tailwind utilities `bg-hkr-*`, `text-hkr-*`); source of truth
  is the project doc `claude/HKR_brand_tokens.md`. Light ground only: NO navy and NO red as backgrounds; navy for
  type and marks, red (`--hkr-action` = shadcn `--primary`) only for the one primary button per screen and alerts.
  No dark theme (`.dark` mirrors light).
- Fonts: Archivo (headings, `--font-heading`, applied to h1–h3 and `.font-heading`) + Source Sans 3 (body).
  Tables and `[data-tabular]` use tabular-nums.
- Logo `public/brand/logo.png` (transparent) in sidebar, mobile menu, login, /apply; brand photos in `public/brand/photos`.
- `/settings/brand` (admin) shows every token, buttons, chips and a sample table: check it before styling new screens.
- Client-facing figures on /apply come from the SOP (12-month warranty, 1–2 % defects, MOQ US$20,000, sample from
  US$10,000 for 400+/month). Never show prices or engine percentages on /apply.

## /apply landing (Oct 27 2026)

- Link format shared with leads: `/apply?lang=es|en&src=wa|email|linkedin|expo|direct&ref=<owner first name>&utm_*`;
  stored in `lead_form_submissions.src / ref / utm`. Leads → "Share form" builds these links (admin + bd) with a QR.
- Public reference `HKR-YY-NNNN` from `lead_form_submissions.ref_no`; written to the lead timeline and prefilled in the
  WhatsApp message of the thank-you page.
- Thank-you WhatsApp number: the lead market's number (`wa_number_by_market`, active, not demo), else the setting
  `apply_whatsapp_public` (Settings → Landing page). Empty → the WhatsApp button is hidden.
- "How did you hear about us" = other → required free text (`heard_other`, also in the timeline).
- Welcome-kit buttons (who we are, videos/photos, booklet) show "Coming soon" until marketing files exist
  (planned: `marketing_assets` + public bucket, Settings → Landing).
- Form fields: step 1 company/country/city/website; step 2 business_type, sells_iphones, sells_refurbished,
  volume_range, heard_about(+other); step 3 contact_name, title, dial_code + phone_national, email, opt-in.
  Draft kept in localStorage (`hkr_apply_draft`). Segment cards preselect volume_range (small→100-399,
  medium→400-999, large→1000+).

## Decisions log

- Oct 2026: EU batch cutoff follows European summer time — always Friday 12:00 on the Amsterdam clock.
- Oct 2026: finance fields → separate `*_finance` tables (not column grants).
- Oct 2026: GitHub repo made PUBLIC (Gabriel's choice) so Vercel Hobby can deploy it; Gabriel accepted that
  default settings in migrations are visible. Never commit secrets, client data or real prices.
- Oct 2026: Phase 0 seeds four users including Arslan (bd, no accounts), per Gabriel's Phase 0 prompt.

## Leads rules (Phase 1, decided by Gabriel Oct 2026)

- Stages: New → Contacted → Replied → Qualified → Meeting → Sample/Proposal → Won → Lost (Lost needs a reason).
- /apply: Tier A (not disqualified) → Qualified; Tier B, C and disqualified → New. Disqualified leads are kept, flagged.
- No automatic owner (`settings.lead_owner_by_market` all empty); new submissions show in every BD user's My day.
- Target countries list starts EMPTY → max score 60 → no Tier A until Gabriel fills it in Settings.
- Form options: volume <100 / 100–399 / 400–999 / 1000+ (stored as lower bound 0/100/400/1000);
  business types in `src/lib/leads/constants.ts` incl. the 6 exclusions of brief §3 row 8.
- Merge key: email, then phone (E.164). Unique indexes enforce one lead per email and per phone.
  Form merge updates the lead with the new answers; imports only FILL EMPTY fields.
- Brevo: on create/stage/market/language change the lead goes to list `<Stage>-<Market>-<LANG>`
  (created automatically in Brevo folder "HKR System"); example.com / .test emails are never sent.
- "Replies waiting": stage Replied and no contact logged since entering Replied (Phase 2 adds WhatsApp).
- Market from country: Europe → EU, Latin America & Caribbean → LATAM, US + territories → US, rest → ROW.

## Leads → Outreach (Gabriel, Dec 10 2026)

- What it is: Gabriel sends broadcasts ONE BY ONE from his own WhatsApp (wa.me links, ~300 an hour). Leads → **Outreach**
  (`/leads/outreach`, admin + bd) builds the block, opens each chat with the message written, logs every contact and times the
  session. Nothing is sent by the system; the Cloud API broadcasts (WhatsApp module) are a separate thing.
- Lead status = Gabriel's list, `leads.outreach_status` (enum `lead_outreach_status`; null = "Not contacted yet"): No response
  (Sin respuesta) · Contacted · following up · Interested · Qualified · following up · Sample order in progress · Converted · Not
  qualified · Not interested. Labels and order in `src/lib/leads/outreach.ts`. The status drives the pipeline STAGE one way (trigger
  `leads_a_outreach_sync`; a stage further along is never pulled back): no_response → Contacted · follow_up / interested → Replied ·
  qualified → Qualified · sample_order → Sample/Proposal · converted → Won · not_qualified / not_interested → Lost with that reason.
- **Not interested is never deleted** (Gabriel): it leaves every queue and All leads hides it unless the status filter asks for
  "Not interested (hidden list)" — the number stays, so a later import cannot bring it back as new.
- Hot lead = status follow_up / interested / qualified / sample_order (no status yet → stage Replied, Qualified, Meeting,
  Sample/Proposal). SQL `lead_is_hot`, same rule in outreach.ts.
- Queue rule (rpc `outreach_start(region, size, message, include_hot)`; plain-code copy `buildQueue`, unit-tested): first the hot
  leads of EVERY region whose last contact is ≥ 72 h old (oldest first), then the cold leads of ONE region — never contacted first,
  then the oldest contact. Region = US · EU · UK (country GB, apart from the EU) · LATAM · ROW (`lead_region`); "Auto" = the
  region whose cold leads have waited longest (so the regions are worked in turn and then start again). Never in a queue: no
  phone, `whatsapp_status = 'no'`, Won / Lost / converted / not qualified / not interested, disqualified, contacted less than
  72 h ago, or pending in someone's open session (two people never get the same lead; an advisory lock builds one queue at a time).
- 72 hours = setting `outreach_follow_up_hours`, measured between two instants (`leads.last_contact_at`, UTC, kept by trigger
  `lead_events_contact` from every contact) — the same answer in Hong Kong, El Salvador or anywhere. Block sizes 100 / 200 / 300
  or any number up to 500.
- Contact history: `lead_events` kind contact now carries `channel` (whatsapp / call / email / other), `outcome` (the status it
  left), `occurred_at` (when it really happened; imported history is older than the row) and `session_id`. A first contact
  without a status sets "No response". Lead page: "Contact history" card on top with "Contact on WhatsApp", "Log broadcast
  message", "Log call made", "Only change the status" (`components/leads/lead-contact.tsx`, action logLeadContact).
- Sessions: `outreach_sessions` (one open per person; region, message, start / end, pauses) + `outreach_session_leads` (order,
  hot, result pending / sent / call / sent_call / skipped / no_whatsapp, status set, note, what the lead was before → Undo). Written ONLY by
  rpc (`outreach_record`, `outreach_undo`, `outreach_pause`, `outreach_finish`, `outreach_set_message`); read: own sessions,
  admin all. `outreach_session_data` = the whole work screen in one call; view `outreach_session_stats` for the history table.
- Work screen v2 (Gabriel's feedback, Dec 14 2026 — replaces the "one Enter does everything" loop; `components/leads/
  outreach-workspace.tsx`, optimistic). Three separate, visible steps: what was done → **Save** → **Next**.
  - "Open WhatsApp" (green, key W) opens the chat (message written by the link AND copied; too long → chat opens empty, paste;
    a HOT lead opens without the broadcast text) and marks "WhatsApp message sent". Enter NEVER opens WhatsApp.
  - "What did you do?": WhatsApp message sent (T) · Call made (C) · No contact (S; the result `skipped`: keeps a status / note
    without a contact) · Not on WhatsApp (X). Then "Lead status" (1–8, 0 = leave) and the note (N).
  - **A message AND a call for the same lead** (Gabriel, Dec 14 2026: "podremos enviarle un mensaje Y hacer una llamada"): both
    chips can be marked (`toggleChoice` / `choiceOn`) → result `sent_call` (migration 20261214020000: check constraint +
    `outreach_session_leads.event_id2`). It writes TWO contacts in the lead's history — the WhatsApp message, then the call,
    which carries the status and the note — and counts as one message and one call in the summary and in
    `outreach_session_stats`. On an edit each keeps its own time; a single contact corrected from message to call (or back)
    keeps the contact's time; only a contact that is really new (a call added to a saved message) is dated now.
  - **Save** (Enter, also inside the note box) keeps the record and STAYS on the lead: "Saved 12:45 SV — Call made ·
    Interested · “note”". Nothing marked = nothing saved. "After Save, go to the next lead by itself" is a checkbox, off by default.
  - Player bar: Previous · "Lead 3 of 100" · Next with the company and how each was left (keys ← →; the Queue list jumps too).
    Leaving with unsaved changes asks: Save and go / Discard changes / Stay here.
  - Edit: any saved lead opens with what was saved; change it and Save again. `outreach_record` takes the earlier record back
    first and a contact that stays a contact KEEPS its time (migration 20261214010000: editing in a session paused for days
    must not move the lead's last contact / its 72-hour rest); "Undo this record" (U) puts the lead back to not worked.
  - Right column: "Interested in this session (N)" (leads saved here whose status is Interested: company, note, time; click =
    go to it), Queue, Message + preferences (`hkr-outreach-prefs`: open with the app `whatsapp://send` — default — or a wa.me
    tab, prefill, advance after Save).
  - Pure rules in `src/lib/leads/outreach.ts` (draftOf, sameDraft, resultToSave, toggleChoice, applySave, applyUndo, statusOfStage;
    unit-tested); `outreach_session_data` also returns `event_id`, `event_id2` and `prev_status` per lead so an edit shows as the
    database keeps it. Two FKs now point from `outreach_session_leads` to `lead_events`: a PostgREST embed must name one
    (`lead_events!outreach_session_leads_event_id_fkey(...)`).
- Summary (finished session): leads worked, time worked (pauses not counted), per lead, messages, calls, how the leads were
  left, contacted by region, every lead. Outreach page: start form with a live count, "Where each region stands", sessions table.
- Import (Leads → Import): three more columns — "On WhatsApp?" (Sí / Sí (Business) / No → `leads.whatsapp_status`), "Lists it
  comes from" (`leads.source_lists`), "Past broadcast dates" (ISO `YYYY-MM-DD; …` only — ambiguous dates are refused; each = a
  contact at 12:00 El Salvador). A lead with dates starts Contacted / No response; undo import still works (history tagged with
  the batch). Gabriel's "Leads_Consolidados_Difusion" list was cleaned by Claude into one sheet (only numbers on WhatsApp, 2,226;
  day/month-swapped dates fixed) for Gabriel to load in Leads → Import — the file is NOT in this public repo.
- App totals over leads read every row (`src/lib/supabase/select-all.ts`): the API gives 1,000 rows per request.
- pgTAP `32_lead_outreach`, unit `src/lib/leads/outreach.test.ts`, e2e `tests/e2e/outreach.cjs`.

## WhatsApp rules (Phase 2, decided by Gabriel Oct 2026)

- Meta Cloud API direct, through the Meta app in HKR's business portfolio; testing uses Meta's free test
  number and Gabriel's own phone as test recipient (a +1 number). US (+1) numbers never receive MARKETING
  templates (Meta pause since Apr 2025, still active Aug 2026) → broadcasts skip them automatically.
- Webhook: <SUPABASE_URL>/functions/v1/whatsapp-webhook, subscribed field "messages" (Meta app → Use cases → Connect on WhatsApp → Step 2).
- Real messages arrive only if (1) the Meta app is PUBLISHED (privacy policy URL = HKR website "Legal Notices" page) and
  (2) the WhatsApp account is subscribed to the app: Numbers → "Import numbers from Meta" does this (POST <WABA>/subscribed_apps).
  Live since Oct 27 2026 on Meta's test number.
- Visibility: admin all; bd sees chats assigned to her or UNASSIGNED. Since Nov 18 2026 the account specialist has NO Leads and
  NO WhatsApp (Gabriel): nav roles admin + bd; RLS `can_work_leads()` on leads, lead_events, chats (`can_see_conversation`),
  numbers, templates; new-message bells only to admin + bd; a contact's phone links its chat to the account by trigger
  `contacts_link_chat`. pgTAP `22_specialist_scope`.
- Unknown number writing in → new lead (stage New, source whatsapp_inbound).
- Opt-out: button/text "Stop promotions", STOP, BAJA… → whatsapp_opt_in = false (never in broadcasts).
- Broadcasts: bd/admin create drafts, only admin approves (DB trigger); per-number daily limit (default 200);
  number auto-paused when Meta quality is RED. Specialist has no access to broadcasts.
- Number per market (setting wa_number_by_market): LATAM → US number (none yet); EU incl. UK → European numbers.
  Oct 27 2026: production number = a Netherlands number, label NL-1, market EU, registered on the production
  WhatsApp account; payment method added in Meta. Gabriel chose NEW numbers over migrating his WhatsApp Business
  app number (app "warm-up" does not transfer to the API). Oct 30 2026: a US (+1) number for LATAM is bought (label US-1,
  market LATAM; number in the private project doc) but NOT added: Meta's 2-number limit is full until business verification.
  Gabriel's decision: launch broadcasts in EUROPE first (NL-1), LATAM afterwards.
- Meta rules learned: `hello_world` can only be sent from Meta test numbers (#131058); test numbers only send to
  numbers on Meta's recipient list (#131030); every broadcast needs an APPROVED template of the production account;
  new accounts get slower template reviews. Meta allows 2 numbers until the business is verified.
- Setup status, ids and next steps (not for this public repo): project doc `claude/WhatsApp_setup_status.md`.
- No welcome template yet (setting wa_welcome_template empty → not sent).
- Lead → Qualified: owner notified in-app AND by email (Brevo); no owner → all admin + bd.
- Notifications (bell): new WhatsApp message (assignee or everyone if unassigned; one per chat while unread),
  broadcast replies (creator), new form/WhatsApp leads (owner or admin + bd). Accounts needing attention and
  RMA batches ready are to be added in Phases 3–4 (Gabriel's request Oct 27).
- Leads overview "closest to converting": Sample/Proposal, then Meeting, then Qualified; then tier, score.
- Broadcast cost estimate (Gabriel, Oct 28 2026): "Count recipients and cost" in the form and the broadcast page show
  recipients × Meta list price per market (`src/lib/whatsapp/pricing.ts`, unit-tested). Market = Meta pricing market of the
  phone's CALLING CODE (+44 → UK; only +1/+7 split by area code; Meta groups like "Rest of Western Europe"; unlisted → Other).
  Prices: setting `wa_message_rates` (USD per delivered message, marketing/utility/authentication, `as_of`), not confidential
  (bd sees the estimate), edited by admin in Settings → WhatsApp message prices; seeded with Meta's rates read 28 Oct 2026.
  Skipped (US marketing) and failed recipients are not counted. Meta may add taxes; client replies are free.

## Accounts and orders rules (Phase 3, Oct 27 2026)

- Owner and specialist live ONLY in `account_assignments` (no owner column) — Gabriel's decision. bd sees accounts
  where they are owner; admin assigns. Specialist (and admin) create accounts (wizard P1); bd edits own accounts.
- Client code AAA-CC-NNN (SOP §2.1), check constraint; `settings.account_code_last_seq` follows the highest REAL code
  (demo accounts `is_demo` use 9xx and never move it); only admin changes a code.
- Route: intermediary set → client pays EUR (partner invoice, uploaded) else USD (SOP §2.4). invoice_format JSON:
  battery_line_separate / show_ce_text / show_note / plain_lines = the account's DEFAULT, copied to each order and changeable
  per order (Nov 3 2026). Delivery set-up per account, copied to each order.
- Orders: number ORD-NN per account (trigger). Totals by trigger `order_recalc` (never typed): subtotal + separate
  battery line (qty × battery_unit_usd, only if the account's format is separate and the SKU is battery_eligible)
  + freight + customs − RMA discount; USDT adds settings.usdt_fee_pct (0.85 %) of that; deposit settings.deposit_pct (10 %).
  MOQ (US$20,000; first order US$10,000) is a warning in the form, not a block.
- Status flow Quoted → Invoiced → Deposit paid → In preparation → Ready to ship → Balance paid → Shipped → Delivered →
  Closed; one step at a time (admin can set any). Deposit/Balance paid come from an ADMIN-confirmed payment.
  "Ready to ship" = goods ready in HK with balance due (status); "Clear to ship" (computed in view `order_overview`)
  = balance confirmed + IMEI loaded + (client LABEL file | courier for our booking). Shipped needs Clear to ship + AWB.
- Deposit paid automatically (Gabriel, Nov 6 2026): besides "deposit confirmed while Invoiced", an order that REACHES Invoiced
  with a confirmed deposit (confirmed while still Quoted) moves on to Deposit paid by itself (trigger `orders_deposit_paid_auto`,
  pgTAP `18_deposit_paid_auto`); the migration moved the orders already in that state.
- Payments: anyone with the account records (status awaiting_confirmation, expected amount and difference computed);
  only admin confirms/edits/deletes (SOP P3). Bell: admins get "Payment to confirm"; owner + specialists get
  "Ready to ship, balance due".
- Finance: `orders_finance` (base cost, margin %) and `order_lines_finance` (base price) — admin only.
- IMEI master: 15 digits + Luhn; unique across all accounts; upload reports duplicates/invalid; shipped_at set on Shipped.
- Files: private bucket `account-files/<account_id>/orders/ORD-NN/<CODE>_ORD-NN_<KIND>.<ext>` (or /general/);
  uploaded from the browser (storage RLS by account), registered in `files`; opened via /api/files/<id>.
- WhatsApp: a phone of an account contact links its chat to the account (no lead is created); hook
  `onOrderStatusChange` stays inactive until an order-status utility template is approved.

## Invoices (Phase 3 remainder, built Oct 30 2026 from the 5 reference invoices — NOT in the repo)

- Table `invoices` (one live per order): number = MMDDYYYY of the invoice date, `-2`, `-3`… when the date repeats
  (trigger); status Draft → Approved (admin only) → Sent; admin reopens (version + 1) or voids; approved content frozen
  (trigger). Specialist + admin prepare; bd reads (own accounts). On approve the order gets `hk_invoice_no`.
- Lines (`src/lib/documents/invoice-lines.ts`, unit-tested against the Kopious invoice to the cent) follow `order_recalc`:
  one line per model/storage/grade/battery/price with "Colors: Black(10), White(5)"; "New Battery cell 0 Cycle" only for
  battery-eligible models; CE Marked (UKCA for GB) when the account's format says so; then "New battery cell" (separate
  format), "Customs Clearance", "Shipping HK to <country>" (qty × unit when it splits exactly), "RMA discount",
  "USDT Fee (x%)". Descriptions are editable on drafts (SIM, battery health, colour mix); amounts never.
- Header blocks from the account (legal name + new `billing_address`, `vat_eori`, `company_ids`), the order's ship_to
  and first contact; fixed texts in setting `invoice_texts` (FOB HK, Pre-payment, FEDEX/DHL Express…).
- Issuer per billing entity (setting `invoice_issuers`: company, address, phones, signer, bank lines for wire, USDT lines,
  stamp image as data URL) — filled by Gabriel in Settings → Invoices; NEVER in this public repo. Stamp only on approved.
- "Mark as sent" stores `[code]_ORD-NN_INV-HK(_vN).pdf/.xlsx` (kind INV-HK) in the order folder → client portal shows them.
  Downloads on the fly: /api/invoices/<id>/pdf|xlsx (drafts say DRAFT).
- USDT fee: 0.85 % is the current one (Gabriel, Oct 30 2026).
- Nov 4 2026 (Gabriel): the date cell reads "Invoice Date: MM-DD-YYYY"; the notify party "Contact:" shows a person's NAME (the
  order's reception contact if it has letters, else the account's first contact). Ultimate consignee = the account's legal name +
  billing address (Account → Edit), Ship to = the order's address; the stamp prints only once an admin approves.
- Invoice number (Gabriel, Nov 2 2026): `<client code>-INV-NN`, a sequence per account (`invoice_next_number_for`), never
  reused (voided keep theirs); replaces MMDDYYYY for new invoices. The order form no longer types INV-HK: the approved
  invoice fills `orders.hk_invoice_no`.

## Invoice design, credit notes on orders, format per order, pencil edit (Gabriel, Nov 3 2026)

- Invoice = HKR's ORIGINAL Excel invoice "tal cual es". `src/lib/documents/invoice-template.json` is the original's grid
  (column widths, row heights, merges, fonts Times/Courier/Calibri, borders, grey fills, number formats, fixed labels) with NO
  data (public repo); `invoice-layout.ts` fills it (rows 1–23 header, ≥ 9 line rows, footer moved down when there are more
  lines; unit-tested). The xlsx is written cell by cell from it; the PDF (`invoice-pdf.tsx`) draws the same grid at 100 % with
  the original margins (Times → Times, Courier New → Courier, Calibri → Helvetica 0.88). Never restyle it.
- "RMA discount" is no longer typed: table `credit_note_applications` (credit note → order, amount). Only APPROVED (or issued)
  USD credit notes of the same client; one credit note can be split across invoices, never over its amount; credit notes may
  or may not carry an RMA / IMEIs (Telcos lists IMEIs, Haslet nothing). `orders.rma_discount_usd` = Σ applications (trigger;
  a typed change is ignored); the credit note turns Applied when fully used (back to Issued if removed). The invoice prints
  one line per note: "Credit note <code>-CN-NN". Approved/sent invoice → applications locked; admin reopens the invoice
  (new version) to add a credit note to an earlier invoice. Order page → "Credit notes" panel; credit note page lists where
  it was applied. Orders before Nov 3 with a typed discount still print "RMA discount".
- Invoice format per ORDER: `orders.invoice_format` copied from the account's default on insert; changed on the order form
  ("Invoice format (this order)"); `order_recalc` (separate battery line) and the invoice (CE, plain lines) read the order's.
- Pencil edit: `components/edit-lock.tsx` = read-only (disabled fieldset, Save buttons hidden) until ✏️ Edit; Cancel discards;
  locks again after Save. The ✏️ ALWAYS sits at the top-right corner of its card (Gabriel): bar "corner" (default; `Card` is
  `relative` and its header leaves room), "top" for a block made of several cards, "inline" only for a row inside a table;
  in Settings sections it sits left of the open/close arrow. One pencil per card. Used on every Settings section, account Set-up, lead details/stage/owner/next action, order
  shipping / intermediary / invoice draft, RMA notes and unit credits, batch shipment, credit note editor, base list, list
  percentages, finance goals, WhatsApp numbers. Creation forms (new order/account/RMA/credit note/lead) are not locked.
  Browser tests click `[data-testid=edit-unlock]` before typing.
- Historical sales (2 years, no invoices/IMEIs): Gabriel sends the file after testing; he creates the clients by hand first.
  Plan: admin importer with preview + rollback → closed "historical" orders (no invoice/IMEI/payments/alerts) that count in
  dashboards, sales mix, client history and the price engine (Gabriel: yes).

## Order lines: model, colours, options, Magic invoice creator (Gabriel, Nov 2 2026)

- A line = model + GB chosen from the client's APPROVED price list (no list → the models of the SKUs; or free text) by
  TYPING with Google-style suggestions ("14 pro 256", "ip15pm" — `src/lib/orders/model-search.ts`, unit-tested);
- Ship-to on a new order is pre-filled: the account's last order's ship-to, else its legal name, billing address, country
  and first contact (`loadFormAccounts.ship_default`); editable per order.
- (line model)
  `order_lines.model`, `storage_gb` (SKU lines before Nov 2 are filled from the SKU by trigger).
- Colours: Mixed (`colors_mixed`) or a split `colors` [{color, qty}] by the model's OFFICIAL colours shown as
  "Midnight (Black)" (`src/lib/orders/colors.ts`, 12 → 16 series + 16e; add new models there). The split must add up to the
  line quantity: blocked in the form, the action and the DB trigger `order_lines_options` (50 ≠ 25 + 26).
- Options per line: CE Marks (ticked by default when the account's invoice format has show_ce_text), IMEI matching color,
  ONE battery option: New batteries (only one billed: separate "New battery cell" line, US$/unit typed per line), Boosted
  to 100%, 85%+ BH + Boosted, 80%+ BH (not boosted; EVERY iPhone since Nov 17 2026 — was iPhone 14+ only). `battery_new` = option 'new'
  (kept in step by the trigger); null option = lines before Nov 2. iPhone 16 series never gets the battery line.
- Invoice description prints battery text, CE (UKCA for GB), "IMEI matching color", grade, "Colors: Midnight/Black(25), …" or
  "Colors: Mixed" — unless the account's invoice_format.plain_lines is on → "Used iPhone 12 128GB" only.
- Magic invoice creator (New order page): paste the client's order as it comes (EN/ES) → `src/lib/orders/magic.ts`
  (rule-based, FREE, unit-tested; no AI API) reads model, GB, qty, colours (also "negros", "black" → Midnight…),
  Mixed, battery, CE, IMEI matching; reports what it could not read; nothing is saved until "Create order".
  Nov 9 2026: a model written alone as a heading applies to the GB lines below it ("iPhone 15 Pro Max" / "- 256GB x2: 1 Natural
  Titanium, 1 Black Titanium" — client order sheets); "Cancel" empties the box and the report and puts the lines back as they were
  before "Read the order". e2e `tests/e2e/magic-cancel.cjs` (read-only).

- eSIM only (Gabriel, Nov 6 2026): iPhone 14 / 15 / 16 lines (16e included) have "SIM: Physical SIM + eSIM | eSIM only" —
  SAME price (it is not a separate list row). `order_lines.sim_option` null | 'esim' (trigger `order_lines_sim_check` refuses
  it on other models; `simChoice()` in colors.ts); the invoice prints "eSIM only" after the GB and groups it apart. The Magic
  invoice creator reads "esim only" / "solo esim". pgTAP `17_order_line_sim`.

## Order page (Gabriel, Nov 3 2026)

- Tabs like the account page, switched instantly in the browser (`components/orders/order-tabs.tsx`, ?tab= kept): Overview
  (lines, totals, delivery), Payments, Invoice, Credit notes, Intermediary, Shipping, Documents, Timeline & notes, Finance
  (admin). Above the tabs, always visible: next action + money indicators (Invoice total · Received (confirmed, green) ·
  Waiting for confirmation (amber) · Still due (red; green "Paid in full" at 0) · next amount to ask for).
- Payments = an account statement: the invoice as the charge, confirmed payments as received with a running balance;
  proofs awaiting an admin are shown in brackets and do not lower the balance; footer = balance still due.
- Intermediary per ORDER: `orders.intermediary_id` (any company: Global Connect, Galimix, DWT…; "Direct" = none). A new order
  takes the client's LAST order's route (Nov 4); chosen on the order form or the Intermediary tab (admin can add a company there).
  RMA batches still group by the ACCOUNT's intermediary.
- Older browser tests keep every tab panel visible and click every ✏️ automatically (`tests/e2e/unlock.cjs`);
  `tests/e2e/edit-lock.cjs` checks the lock and the tabs themselves.

## Intermediaries list (Gabriel, Nov 9 2026)

- "Like Amazon addresses": Settings → Intermediaries (admin) = the list of companies that invoice the client for us (Global
  Connect, ASR, Galimix, PGS Megastore…), one card per company with Gabriel's fields: company name, VAT / EORI, contact name,
  contact phone, email, address (+ country, RMA batch cut-off day); "+ Add intermediary", one "Save intermediaries"
  (`settings/intermediaries.tsx`, action saveIntermediaries; same name in another case refused); Remove only when no order,
  client or RMA batch uses it (deleteIntermediary). Order form → Route has "+ New intermediary…" (admin; created on Save order,
  an existing name is reused — `resolveIntermediary` in orders/actions.ts, also used by the order's Intermediary tab); specialists
  pick from
  the list. Migration 20261109010000 adds vat_eori, contact_phone, contact_email (`contact` = contact name). e2e `tests/e2e/intermediaries.cjs`.

- Nov 18 2026 (Gabriel: Atreyi onboards accounts): admin AND account specialist add / edit companies — Accounts →
  "Intermediaries & clearance" (`/accounts/intermediaries`, same editor as Settings, no Remove) and "+ New intermediary /
  clearance company…" on the order form / Intermediary tab; removing stays admin only (RLS `intermediaries_insert/update`).
  pgTAP `23_intermediaries_specialist`.

## Invoiced company vs ship-to vs contact (Gabriel, Nov 9 2026, from the Telcos invoice)

- Ultimate consignee = the company HKR INVOICES. Via an intermediary (Galimix, Global Connect…) or a clearance company (Barry
  Trading…) → that company (the end client's name does not appear); direct → the client. Both kinds pay HKR in USD (Gabriel),
  so they share ONE list: `intermediaries.kind` intermediary | clearance; identifiers `rsin`, `eori`, `kvk`, `vat` (separate;
  usually only VAT; `vat_eori` is the old single field, copied to `vat`, unused). Settings → "Intermediaries & clearance".
- Shared list, per-client SUGGESTIONS (Gabriel): `account_intermediaries` (account, company; RLS has_account_access). The order
  form / Intermediary tab list the client's saved ones first with ★ and offer "Save for this client" (ticked by default) for any
  other; migration 20261110010000 started them from the companies each client already used.
- Ship to = the client's saved addresses (logistics that receive the cargo), unchanged. Notify party = contact name, email, phone
  (`invoices.notify` {contact, email, phone}; older invoices may still carry `address`): the company's contact when it has one,
  else the order's reception contact / the account's first contact.
- Invoice header grows and shrinks (`invoice-layout.ts`): the address block has as many rows as the longest of consignee /
  ship to (at least the original 4); empty lines are never printed; Contact / Email / Phone fill the original's three notify rows
  in order. Company block = `companyLines()` in `src/lib/documents/invoice-parties.ts` (name, address lines, country unless the
  address ends with it, then RSIN, EORI, KVK/CoC, VAT only when given). Unit-tested; e2e `tests/e2e/intermediaries.cjs`.

## Import an invoice made in Excel (Gabriel, Nov 9 2026; plan approved the same day)

- Sales → "Import invoice" (/orders/import, admin + account_specialist): choose the client (the end client is often not on the
  invoice) + upload the .xlsx → server action `readInvoiceExcel` (orders/import-actions.ts) → the normal order form, filled in,
  with an "Imported invoice" card. Nothing is saved until Create order.
- Reading (`src/lib/orders/invoice-import.ts`, pure, unit-tested with an INVENTED grid; `invoice-import-xlsx.ts` = exceljs → grid,
  formula results used, missing ones computed): everything is found by LABEL ("Invoice No:", "Ultimate Consignee", "Ship To",
  "Notify Party", "Line #", "Total C.F.R.", "Date of Order:"), never by fixed cells — HKR's invoices move rows. Product line =
  model (magic.ts findModel) + GB + qty + price; description → eSIM only, CE/UKCA, battery (New / 80%+ BH / boosted; other % →
  none + note), colours "Black(10), Blue(10)" (not adding up → Mixed + note). "New battery cell" → the order's battery line when it
  bills exactly the system's eligible units (never iPhone 16), else a charge line; Shipping / Customs → per unit when qty = units,
  else total; "USDT Fee" → method USDT when it equals today's fee, else a charge line + method Mixed; negative "RMA's Discount" /
  "Credit note" / "Nota de crédito" / "CN" / "NC" lines → credit notes on the order (Nov 17: the client's approved one of exactly that amount, else a new one);
  any other line → order charges (negative = discount); bank/wallet text ignored. "Not boosted" / "no boost" / "sin boost" is
  never read as Boosted (`saysBoosted`, colors.ts; also the Magic invoice creator).
- `planImport()` checks with the same calculator as the order (calc.ts) that the order total = the Excel total to the cent; the form
  shows green/red and Create order stays off while they differ. Tested against Gabriel's 6 real invoices (all match; NOT in repo).
- Route: the Ultimate consignee = the client (direct) or a company of Settings → Intermediaries & clearance (names compared without
  punctuation / legal forms); otherwise Direct + a note. Ship to: a saved address of the client by company/label, else "+ New
  address…" pre-filled from the Excel block (country, phone, email, contact from Notify).
- On Create order (`finishImport` in orders/actions.ts): `hk_invoice_no` = the Excel number, the original .xlsx saved in the order
  folder as INV-HK (`[code]_ORD-NN_INV-HK.xlsx`, goes with the form through a hidden file input), status chosen in the card:
  Quoted · Invoiced (specialist and admin) · "Closed — already paid" (admin only: status Closed + ONE confirmed balance payment for
  the total, note "Paid before the system — imported invoice N", method wire or usdt) — for the historical sales. No system
  invoice is made (the Excel IS the invoice). e2e `tests/e2e/invoice-import.cjs`.

## Credit notes right on the order (Gabriel, Nov 17 2026)

- Invoice number of an imported Excel (Gabriel, Nov 17 2026): the Excel's number is an OLD one. Quoted / Invoiced → the SYSTEM
  invoice is created as a draft (client's next `<code>-INV-NN`, HKR's official format, dated as the Excel); the Excel is kept as
  kind OTHER `[code]_ORD-NN_EXCEL-<old no>.xlsx` (reference only, not in the portal); hk_invoice_no is filled when the admin
  approves. "Closed — already paid" (historical) keeps the Excel's number (hk_invoice_no) and the Excel as INV-HK, no system invoice.

- Delivery set-up: a NEW order starts with "Our courier booking" (Gabriel); an imported invoice too (its Shipping line = HKR's
  FedEx courier; without one a note asks to check it). Existing orders keep theirs.

- "The RMA's discount must be backed by a credit note, created on the same page": the new-order form and the import have a card
  "Credit notes (RMA discount)" (`components/orders/order-credit-notes.tsx`): use an approved credit note of the client (amount
  ≤ what is left) or "+ New credit note" (reason + amount). The order page → Credit notes tab creates one too (no trip to RMAs).
- Admin: created, approved and applied when the order is saved. Anyone else (Gabriel chose "pending for the SD", SOP P10): a DRAFT
  linked to the order (`credit_notes.pending_order_id`, `pending_amount_usd`), admins get a bell (+ email with Brevo), NOT in the
  order total meanwhile (form shows "waiting for the SD"; the import total check counts it); when the admin approves it (order page
  "Approve and apply" or the credit note page) trigger `credit_notes_apply_pending` applies it to that order. If the invoice was
  approved meanwhile it stays pending (admin reopens the invoice). Server: `src/lib/orders/credit-notes.ts` (addCreditNotesToOrder,
  loadAvailableCreditNotes). pgTAP `19_bh80_pending_credit_notes`, e2e `tests/e2e/invoice-import.cjs`.

## Delete an order (Gabriel, Nov 18 2026)

- Admin only: order page → Overview → card "Delete this order" (type ORD-NN to confirm) → rpc `order_delete` (security definer)
  + the action removes the order's storage folder → back to /orders?deleted=ORD-NN. Refused with a CONFIRMED payment, an
  APPROVED/SENT invoice (void it first) or shipped IMEIs; the card lists the reasons. Goes with it: lines, charges, unconfirmed
  payments, events, finance, the draft invoice, IMEIs not shipped, file rows + files. Applied credit notes are released (back to
  Issued). A VOIDED invoice stays with its number (`invoices.order_id` nullable, on delete set null; `invoices_before_write`
  allows it only inside order_delete). The audit log keeps the deleted rows. ORD-NN may be given again to a new order.
  pgTAP `20_order_delete`, e2e `tests/e2e/order-delete.cjs`.

## Per-order route, saved addresses, searchable dropdowns (Gabriel, Nov 4 2026)

- Every dropdown is searchable "Google style": `components/native-select.tsx` keeps a hidden real <select> (forms, onChange and
  Playwright `selectOption` keep working) under a text box that filters as you type (`src/lib/search-options.ts`, unit-tested:
  accents/case ignored, every word must match, names starting with the text first). Keep using NativeSelect with <option>s.
- The account wizard no longer asks Route, invoice format or delivery set-up: they are chosen on each ORDER (order form →
  "Route (who invoices the client)", "Delivery set-up", "Invoice format (this order)"). The account columns intermediary_id,
  currency, invoice_format, delivery_setup now mean "what the client's LAST order used" (trigger `orders_remember_on_account`),
  so a new order starts from the last choice and the RMA batches / RMA ask queue (grouped by the account's intermediary) work.
- Saved addresses per client "like Amazon" (`account_addresses`: label, kind client/forwarder/clearance/other, company, contact,
  phone, email, address, city, country, archived; RLS has_account_access, delete admin only). Account → Contacts tab →
  "Shipping addresses" (✏️). Order form → "Saved address" (pre-picks the last order's) or "+ New address…" (saved to the list
  unless unticked). `orders.address_id` + the order keeps its own copy in `ship_to` (now with email). LATAM forwarders only
  receive/dispatch (the client pays HKR in USD) — they are NOT intermediaries.

## Intermediary orders (Gabriel, Nov 2 2026)

- Flow: our invoice (USD) → the intermediary → they invoice the client in EUR → the client pays them → they pay US in USD.
  Every amount we expect/confirm is USD against OUR invoice (`order_overview.payable_total = total_usd`; payments always
  USD). The intermediary invoice (number, EUR amount, INV-EU file) is added LATER on the order page (Intermediary panel)
  and is a reference only; `pays_in_eur` now just means "has an intermediary invoice".
- Deposit: usually the 10 % reaches us; sometimes (small deposits, "usually under US$5k") the intermediary keeps it and
  sends 100 % when the order is ready → order flag `deposit_with_intermediary` (set by hand): deposit expected 0, balance
  100 %, the order may move to Deposit paid without a deposit payment.

## Modules per user (Gabriel, Nov 18 2026)

- "Debe haber un lugar donde yo pueda cambiar los accesos a los módulos": Settings → Users → per user a Yes/No box per module
  (Dashboard, Accounts, Sales, RMAs, Price lists, Leads, WhatsApp). `profiles.sections` text[] (null = every module of the role;
  all ticked saves null); the ROLE is the ceiling (Finance + Settings admin only; an admin always has everything — check
  constraint + `profiles_sections_guard`: only an admin edits). One rule everywhere: `canUseSection()` (src/lib/nav.ts) for menu,
  `checkSection()` pages, `requireSection()` / `userCan()` (src/lib/auth.ts), bell (notices of hidden modules left out), and SQL
  `has_section(key)` / `has_section_for(user, key)`.
- Database: Leads (`leads_read`, `lead_events_read` = has_section('leads'); `can_work_leads()` = admin/bd AND Leads) and WhatsApp
  (`can_see_conversation`, numbers, templates; broadcasts via `can_broadcast()` = admin/bd AND WhatsApp — no longer tied to Leads).
  Other modules' data shown inside Accounts (orders, RMAs, price lists) stays: no interference; their buttons hide when the module
  is off (e.g. price list Prepare / Mark as sent on the account tab). A contact's phone links its chat by trigger `contacts_link_chat`.
- pgTAP `22_user_modules`, e2e `tests/e2e/user-modules.cjs`.

## Go-live (Oct 30 2026)

- Real data from Monday Nov 2 2026. Gabriel chose: delete the demo data (script `supabase/manual/delete_demo_data.sql`,
  run once by hand); stay on free plans for now → weekly backup cron `/api/cron/backup` (Sunday 04:00 UTC, vercel.json)
  exports every table to the private bucket `backups/YYYY-MM-DD/<table>.json`; result in setting `last_backup`.
- Users: logins are created in Supabase → Authentication → Users; the admin sets role/active in Settings → Users
  (cannot change own admin). SKUs are added in Settings → SKUs (one per line "model, GB, colour"; iPhone 16 → no battery line).
- /settings/go-live (admin) shows what is still missing (users, demo data, invoice issuer, SKUs, backup, WhatsApp, Meta…).
- Fixed Oct 30: deleting an order no longer fails in `order_finance_recalc` (null order after cascade).
- Settings page (Gabriel, Nov 2 2026): collapsible sections (native <details>, `settings/section.tsx`), closed by default, with an
  index of chips at the top; `/settings#<id>` opens that section (`open-from-hash.tsx`). Ids: users, invoices, skus, whatsapp,
  leads, operations, engine, promotions, intermediaries, landing.
- Browser tests must wait after goto() where a page redirects or a form suggests values: pages stream in after the
  instant loading screen (Oct 28 speed work).

## Dashboards rules (Gabriel, Oct 27 2026)

- Revenue = invoice total (`total_usd`) of orders with status ≥ Invoiced, dated by `order_date` (brief §8).
- Margin is against the REAL cost (Gabriel, Nov 3 2026): real cost = Σ qty × base list price ÷ (1 + setting base_margin_pct,
  6 %) = `orders_finance.real_cost_usd`; margin % = (invoice total − real cost) ÷ invoice total. Credit notes stay inside the
  invoice total of the order where they are applied ("option A, as always"). `base_cost_usd` keeps the base-list total.
  Both views are shown to the admin (order Finance box, sales mix): Margin = profit ÷ invoice total; Markup = profit ÷ real cost
  (6 % base + 1 % on the list → markup 7.06 %, margin 6.59 %).
- Margin visibility: admin all; **a BD user sees the net margin of HER OWN accounts** (decision overriding brief §3
  row 2 for bd), never base cost or company totals; the specialist sees no margin and no revenue widgets
  (brief §8). Served by `sales_orders(from, to)` (security definer); `orders_finance` stays admin-only.
- Sales goals: monthly, company (owner null) + per owner; admin edits in Finance; a BD sees only her own goal.
- Sales history (monthly totals from before the system) and projections: admin only. A month's "actual" = the
  history figure when given, else the system's orders. Suggested projection = average of the last 3 months ×
  (same month last year ÷ the 3 months before it last year) when that history exists — Gabriel writes the figure.
- Account health: needs attention (payment to confirm, deposit due, balance due on Ready to ship, ETA pending,
  open RMAs from Phase 4) > inactive (active account, no order for `settings.account_inactive_days`, default 45 —
  Gabriel had no preference) > open orders > onboarding > OK.
- Menu "Orders" is labelled **Sales** (UI in English); Finance is a new admin menu item.
- Menu counters (Gabriel): per section, red, live counts — Sales (admin: payments to confirm; others: orders needing
  action), WhatsApp (unanswered chats), Leads (unread new-lead notices). RMAs: batch deadlines in Phase 4.

## Price lists (Phase 6 Part A, Gabriel Nov 2 2026)

- Base list = the iPhonePrices xlsx Gabriel sends (model · GB · USD, already at the 6 % base margin). ONE price per model + GB
  for every colour. Names are normalized ("iPhone 15 PM 256 (esim+regular sim)" → model "iPhone 15 Pro Max", note
  "esim+regular sim") and matched to SKUs by model + GB. Saving creates a new approved version; admin only (RLS). Never
  commit real prices: the repo is public (seed uses invented prices).
- Client list = Base × (1 + RMA_c + Extra_c), floor = Base × (1 + RMA_c), rounded to the cent in SQL
  (`price_list_create_draft` / `price_list_reprice`, security definer, so the base stays admin-only).
- RMA_c (SOP 5.2, Gabriel chose the SOP over the brief's 90 days): < 2 CLOSED orders → 1.0 %; else clamp(RMA cost ÷ invoiced,
  0.5 %, 1.5 %). Window = last 180 days, or the last 5 orders (≥ Invoiced) if they go further back. RMA cost = credits of
  units with resolution repair_credit/credit_note + units return_hk × US$45 (setting engine_rma_unit_cost_usd), RMAs closed
  in the window. Inputs: rpc `price_engine_inputs(account)`.
- Extra_c (Gabriel): 1.0 % until the client's 2nd order (≥ Invoiced); from then the engine SUGGESTS min(2.0 %, S × 0.5 %),
  S = R + V + D per SOP 5.3 (minimum 0); a signal without data (no order priced from a list, no Ready→balance dates) = 0
  points and is shown as "No data yet". Combined ≤ 3.5 % (Extra trimmed). Only the admin overrides RMA_c / Extra_c
  (`price_list_set_percentages`); the specialist's draft must stay inside the rails.
- Who: admin + specialist prepare (one draft per account; preparing again replaces the draft); only admin approves; approved
  lists are frozen, the previous one becomes superseded. bd sees approved lists AND floors of her accounts (Gabriel), no drafts.
  Clients see prices only (view `portal_price_list`). Engine parameters for the specialist come from rpc `price_engine_params`.
- Approve files `[code]_PL_yyyy-mm-dd.xlsx/.pdf` (kind PL) in account-files/<account>/pricelists/. Validity = valid_from +
  engine_refresh_days (14); the Price lists menu counter shows lists due (+ drafts to approve for admin).
- Orders: unit price filled from the account's approved list (by model + GB of the SKU); `order_lines.price_list_row_id`,
  `list_price_usd`, `price_source` list/manual set by trigger; a price below the floor shows a warning (SD decides, SOP 5.5),
  not a block; the base price lands in `order_lines_finance` (admin) unless typed.
- Adjustable prices per client (Gabriel, Nov 3 2026): on a DRAFT client list, ✏️ "Adjust prices" lets admin + specialist type
  a price per row (`price_list_rows.engine_price_usd` = engine, `price_usd` = final, `adjusted_by/at` stamped by trigger
  `price_list_rows_adjust`; back to the engine price = not adjusted). Specialist never below the floor (42501, SOP 5.5); engine
  price and floor are never typed. Repricing (admin % change) keeps adjusted prices. The next list is recalculated by the engine;
  the page shows the previous version's price ("Before", "your price then" if it was adjusted). Colours (`src/lib/price-lists/
  adjust.ts`, unit-tested): red < real cost (admin only), yellow < engine price, green > Base × (1 + RMA_c + 1 %). Admin also sees
  Base, Real cost, Margin and Markup per row. e2e `tests/e2e/price-adjust.cjs`, pgTAP `13_price_adjustments`.
- Client price rules (Gabriel, Nov 3 2026): table `account_price_rules` (account, model, GB, fixed `increment_usd` over the base,
  note, last_used_at); admin + specialist manage them (RLS; bd none). `price_list_reprice`: a ruled model = base + rule
  (`price_list_rows.rule_increment_usd / rule_price_usd`), others = engine, typed (adjusted) prices kept. "Remember" on a draft
  row → rpc `price_rule_remember` (price − base, security definer: the base stays admin-only). Account → Price lists → "Price
  rules" card (rpc `price_rules_for`: in_base false = "Discontinued — not in the base"; the model leaves the list, the rule stays
  and applies again if the model returns). The list page shows "Client rules used in this list — check the amounts" (base admin
  only, rule, rule price, vs engine, vs before). pgTAP `14_price_rules`, e2e `tests/e2e/price-rules.cjs`.
- Part B pending: weekly promotions (4 % real-margin floor, US$5 cap) and Haslet-type rotation.

## Price list history and "sent to the client" (Gabriel, Nov 18 2026)

- "Es importante saber qué versión del pricelist tiene cada cliente": table `price_list_sends` (list, account from the list by
  trigger, sent_on, channel whatsapp/email/portal/in_person/other, note). Only approved/superseded CLIENT lists (trigger 23514);
  RLS has_account_access (bd her accounts); delete = author or admin. "Mark as sent to the client" (`components/price-lists/
  sends.tsx`) on the account tab's current list and on the list page ("Sent to the client" card). rpc `price_list_base_versions()`
  = base version numbers/dates for staff, NO prices.
- Account → Price lists: "The client has vN (sent …) — up to date / vM not sent yet"; versions table + Built on (base vN), Approved
  (date · who), Sent to the client. Price lists → History (`/price-lists/history`, tabs `src/lib/price-lists/tabs.ts`): every
  version (base = admin only; drafts not for bd), filters client/brand/list/status/valid from–to, ★ = the version the client has.
- Orders: `orderListVersions()` (`src/lib/price-lists/versions.ts`) → `OrderListVersions` on Overview, Invoice and Finance tabs:
  per brand "prices from vN · current vM · sent to the client: vK on date", amber + warning when the used version was never sent
  (or a different one was). The order form says "Last sent to the client: …". pgTAP `21_price_list_sends`, e2e `tests/e2e/price-history.cjs`.

## Client price lists up to date (Gabriel, Nov 19 2026)

- "Saber a quiénes les hemos actualizado lista y a quiénes no": one state per active/onboarding account and brand
  (`src/lib/price-lists/send-status.ts`, unit-tested): Waiting for approval (draft) > Needs refresh (no list or valid_until reached)
  > Not sent yet (approved, client's last sent version ≠ current) > Up to date. Loader `loadListStates()` (versions.ts); Samsung only
  for clients with a Samsung list. No migration: it reads `price_list_sends`.
- Dashboard card "Client price lists" (everyone with the Price lists module; RLS: bd her accounts): "X of Y up to date" + counts,
  an account counts once by its worst brand; each line → /price-lists?state=<state>. Price lists → Client lists: state chips with
  counts (?state=, kept across the brand tabs), column "Client has" (version · date · channel · USD / EUR door to door).
  Menu counter adds approved, still valid lists never marked as sent. e2e `tests/e2e/list-states.cjs`.

## Lead price list (Gabriel, Nov 24 2026)

- Price lists → card "Lead price list" (under the base cards): a list for PROSPECTS with no client name and NO RMA amortization
  = base × (1 + setting `lead_list_extra_pct`, confidential, default 0 — Gabriel's choice: at 0 % it IS the base list).
  rpc `lead_price_list(brand)` (security definer: admin, or bd with the Price lists module; the specialist none) — the bd never
  reads the base rows or the %. Only the admin sees and changes the % (✏️ in the card, action saveLeadExtra).
- Outputs = the client ones (Excel, PDF, Text, WhatsApp) via /api/price-lists/lead/<brand>/<format>, file `HKR_PL(-SAMSUNG)_<date>`,
  title "HK Refurbished Stock · Price list", dated today (no validity). "Prices in": USD · FOB Hong Kong or EUR door to door via
  any company with an active set-up (Gabriel: Barry Trading — same company as Global Connect/ABC — and PGS Megastore); the
  company's name never on the file. No record of sends to leads (Gabriel: download only). pgTAP `25_lead_price_list`,
  e2e `tests/e2e/lead-list.cjs`.
- Text block (Gabriel, Dec 4 2026): setting `lead_list_intro` {iphone, samsung} (not confidential) printed right after the
  "Date … · Grade A+++ · USD · FOB Hong Kong" line of the Text and WhatsApp lead lists AND client lists (Gabriel: "también para los que
  ya son clientes"; `OutMeta.intro`, `introLines` in intro.ts, used by lead-list.ts and service.ts loadListDoc; not on the internal
  base list; also in door-to-door). Admin edits it in the Lead price list card — ONE ✏️ for the % and the text (one pencil per card).
  Gabriel's wording (New Grade, Physical SIM, 80%+ BH, new battery +$/unit, warranty) lives only in the hosted setting, not in the repo.

## No client name on price list outputs (Gabriel, Dec 14 2026)

- "No quiero que muestre el nombre del cliente… únicamente el código de cliente como máximo": every output of a client list (Excel,
  PDF, Text, WhatsApp, the files saved at approval, door to door) is titled `HK Refurbished Stock · [Samsung ]Price list <CODE>` —
  `listTitle()` in outputs.ts (unit-tested); `loadListDoc` no longer even loads `accounts.name`. File names were already
  `[code]_PL_…`. Files approved BEFORE this date keep the name inside (not regenerated). e2e check in `tests/e2e/price-lists.cjs`.

## Price changes on every output (Gabriel, Nov 24 2026)

- Every list output compares each price with the PREVIOUS version of the same list (client list: that client + brand; base:
  previous base; lead list: previous base × the same lead %, rpc `lead_price_list` returns prev_price_usd / prev_version).
  `OutRow.prev_price` (undefined = no previous version → no marks; null = new model); `priceChange()` in outputs.ts (unit-tested).
  WhatsApp: `🟢⬇️ -$5.10` / `🔴⬆️ +$2.00` / `🆕`; Text: `▼ -$5.10` / `▲ +$2.00` / `new`; Excel: column "Change" (number, green ▼ /
  red ▲ format); PDF: drawn triangle + amount (Helvetica has no ▲▼). Same price = no mark. Door to door: the previous price goes
  through the same rate and fees, so the mark shows the list's change in €.

## WhatsApp → Offers (Gabriel, Nov 24 2026)

- Tab "Offers" (/whatsapp/offers, admin + bd with the WhatsApp module): Gabriel's "Special Volume Deal" broadcast text, word for
  word (`src/lib/whatsapp/offer.ts`, unit-tested): Europe 🇪🇺 = EUR door to door via a route (Barry Trading by default, or PGS
  Megastore; ECB rate − spread, editable; server action offerEurPrices keeps the fees server-side); US / LATAM = base + a typed
  US$ door-to-door amount per unit, plus the fair videos. Prices = the CURRENT base with NO extra margin (Gabriel's choice: the bd
  sees base prices here) via rpc `offer_base_prices(brand)` (with the previous base price). The 3 rows (model + GB) that dropped
  most in US$ vs the previous base are ticked, biggest first; any row can be ticked. Quantities and the new-battery price are typed
  (battery and US amount remembered in the browser); the message can be touched up, then "Copy message". Nothing is sent from
  here. pgTAP `26_offer_base_prices`, e2e `tests/e2e/offers.cjs`.

## Door-to-door EUR price lists for EU clients (Gabriel, Nov 18 2026)

- Per company in Settings → Intermediaries & clearance (admin only; trigger `intermediaries_d2d_guard`): `intermediaries.d2d` jsonb
  {enabled, brackets [{up_to (inclusive, null = above), eur}], fixed_eur, ship_amount + ship_currency EUR|USD, small_under +
  small_eur, shipment_eur, fx_spread}. Real fees are typed by Gabriel there — NEVER in this public repo (tests use invented ones).
- Unit price (`src/lib/price-lists/door-to-door.ts`, unit-tested): EUR = round((client's APPROVED list USD [+ USD shipping]) ÷ rate)
  + bracket fee (on that EUR) + fixed € + EUR shipping. Rate = official ECB EUR→USD (`src/lib/price-lists/fx.ts`, Frankfurter, free,
  cached 6 h) − the company's spread, editable before producing. Small-order and per-shipment fees print as notes.
  Gabriel's set-ups (Nov 18): Barry Trading / ABC / Global Connect (same company) = brackets + EUR shipping HK→NL + small orders;
  PGS Megastore = fixed € per unit + USD FedEx HK→Italy per unit + € per shipment (customs clearance), no brackets.
- EU clients only (accounts.market = 'EU'): Get price list → "Prices in" USD · FOB Hong Kong or "EUR · Door to door via <company>"
  + rate → /api/price-lists/<id>/<format>?mode=d2d&via=&rate= (file `…_D2D-EUR`); the company's NAME is never on the file.
  "Mark as sent" records `price_list_sends.variant` usd|d2d + via_intermediary_id + fx_rate (shown as "EUR door to door via X @ r").
  pgTAP `24_door_to_door`, e2e `tests/e2e/door-to-door.cjs`.

## Door to door in GBP for the UK (Gabriel, Dec 1 2026)

- A door-to-door set-up (`intermediaries.d2d`) has a `currency` EUR | GBP (missing = EUR); EVERY amount in it (brackets — measured on
  the converted amount —, fixed, shipping, small orders, per shipment) is in that currency; the `*_eur` field names stayed.
  Rate = official ECB <currency>→USD (`getFxUsd`, fx.ts) − spread. Chosen in Settings → Intermediaries & clearance ("Client pays in").
  Gabriel's UK route: ABC MOBIL (also a client; does the VAT marginal), GBP brackets + £ shipping per unit, spread 0.01 — real fees
  typed in Settings only, NEVER in this repo.
- Every place with door to door offers each company in its own currency: client lists (EU market incl. UK), lead list, "Mark as sent"
  (`price_list_sends.d2d_currency` EUR | GBP, shown "GBP door to door via X @ r"), files `…_D2D-GBP`, notes "1 GBP = … USD".
- WhatsApp → Offers: market "United Kingdom · GBP door to door" = the EU text with 🇬🇧, "Landed price, UK door-to-door",
  "🚚 Door to door price (UK route)"; routes = companies set up in GBP (Europe lists only EUR ones); battery in £ (remembered).
  pgTAP `27_door_to_door_gbp`; e2e `tests/e2e/door-to-door.cjs` (ASR in GBP) and `tests/e2e/offers.cjs` (UK).
- Samsung offers (Dec 1 2026): Offers → tabs iPhone · "Samsung (US version)" (`?brand=samsung`) = the Samsung US base (rpc
  `offer_base_prices('samsung')`), markets US / LATAM and UK only (`OFFER_REGIONS`); same top-3 US$ drops; the iPhone text without
  "80%+ Battery Health", the battery line and "Physical SIM" — `🆕 *A+++ "New Grade"* | 📱 Samsung US version` instead, and in place of the
  battery lines "✅ No aftermarket screen", "✅ No fake parts", "✅ All screens original reglassed".

## Atreyi's feedback (Gabriel, Dec 3 2026)

- Bank value date: `payments.received_at` is no longer filled with today — empty = "Not verified yet"; the ledger shows it apart
  from "recorded <HK date>" (created_at); the admin writes it from the statement (date box on the row: sent with "Confirm credit",
  or saved on blur on a confirmed payment, action setPaymentValueDate). Nothing in SQL reads received_at (cash cycle uses confirmed_at).
- Files: Rename · Replace (FileUpload → registerFile → rpc `file_replace`: old archived "Replaced by …", payment proofs follow the new
  version) · Archive (reason required) · Restore (admin). Nothing deleted. Rules in rpc `file_can_manage`: admin + account specialist;
  INV-HK, CN, PL admin only; bd none. History in `file_events` (readable with the account) + order timeline. Archived files are hidden
  (Show archived), never in the portal (`portal_files`), never count as the client LABEL (`order_overview.label_ok`).
  UI `components/files/managed-files.tsx` on order Documents and account Files. pgTAP `28_files_value_date`.
- Client code: the account specialist may change it too (`accounts_guard`); issued documents keep the old code.
- Corrections: table `corrections` (order notes = order_events kind note, escalations); author of the original or admin; never
  edited; the note shows "Superseded by a correction", the escalation "Corrected" + the corrections in the copy text; admins get a
  bell for escalation corrections. `components/corrections/corrections.tsx`, action `(app)/corrections-actions.ts`. pgTAP `29_corrections`.
- Collected by the intermediary (`intermediary_collections`; the word is "intermediary", never a company name): the client paid
  Barry Trading / Global Connect / PGS / Galimix…; HKR has NOT received it — never counted as received (Received / Still due / to
  collect stay on payments). USD part of our invoice it covers + original EUR/GBP amount and the intermediary's rate/date/source as a
  REFERENCE only (Gabriel: our USD invoice must arrive complete whatever their rate and fees). Anyone with the account records, admin
  confirms (bell + Sales counter). Confirmed DEPOSIT → order Deposit paid (`collections_after_write`, `orders_status_guard`,
  `orders_deposit_paid_auto`); a collected BALANCE never allows Balance paid — goods ship only when the USD reach HK (Gabriel).
  Settlement = a normal payment "Paid by" the intermediary (`payments.paid_by_intermediary_id`): a balance expects everything still
  due (`payments_settlement_expected`); confirming it settles the collections (`payments_settle_collections`). A short settlement =
  the intermediary owes it ("Still due · owed by X"). Order indicators: "Held by the intermediary (not received)". pgTAP `30_intermediary_collections`.
- Historical orders (`orders.historical`, badge): imported "Closed — already paid" + marked by hand (admin + specialist,
  `orders_historical_guard`). No client list link (lines unlinked; `order_lines_a_historical_guard`); base per line = base list in
  force on the order date (`base_list_at`, `order_historical_bases`; `order_lines_finance.base_source` list | base_at_date | typed).
  Admin, specialist and the bd of the account read (rpc `historical_base_prices`) and correct it (rpc `historical_set_base`, reason
  required, log `base_price_changes`) — Gabriel: they adjust the historical base, never see margin / finance. pgTAP `31_historical_bases`.
- Imported Excel invoice still unpaid: a NEW system invoice `<code>-INV-NN` (Gabriel confirmed; old numbers say nothing about client/order).
- e2e `tests/e2e/feedback.cjs`. In `next dev` the dev-tools badge can cover the portal's sticky "Send RMA request" at phone width
  (rmas.cjs) — run that test against `npm run build && npm start`.

## Shipping, customs, other charges; mixed payments (Gabriel, Nov 4 2026)

- Order form: "Total: N units" under the lines (per model too); card "Shipping, customs and other charges":
  shipping and customs each per unit (`*_mode = 'unit'`, `*_unit_usd` × pieces, recomputed by `order_recalc` when the lines
  change) or one total for the shipment (`'total'`, every older order). Invoice: per unit → qty × unit; total → one amount.
- Other charges / discounts: table `order_charges` (description, optional qty × unit, amount ≠ 0; + = extra charge like a
  debit note, − = discount without a credit note); `orders.charges_usd` = Σ (trigger); each prints as its own invoice line
  after shipping/customs; counted in the total, deposit and USDT fee. Total below zero is refused in the action.
- Payment method "Mixed (USDT + wire)": NO USDT fee line on the invoice; the invoice shows both payment instructions. A single
  payment is wire OR usdt (DB refuses 'mixed'). A USDT payment of a mixed order states "covers US$X of the invoice":
  expected = X × 1.0085; trigger `payments_before_usdt` keeps `received_usd` (what arrived), sets `amount` = what it pays of
  the invoice, `usdt_fee_usd`, `usdt_fee_lost_usd`. Gabriel's rule: 5,042.50 for 5,000 = complete; 5,000 = covers 5,000 and
  the 42.50 fee is a FINANCIAL LOSS (never asked again); 4,900 = loss 42.50 + US$100 still due. Pure-USDT orders unchanged
  (fee line on the invoice). Same rule in `src/lib/orders/calc.ts` usdtPart (unit-tested with these examples).
- Financial losses (confirmed payments) → `orders_finance.financial_loss_usd`; margin % and `sales_orders.margin_usd` subtract
  them; order Finance tab shows the loss; Finance page tile "Financial losses <year>".
- Fixed Nov 4: editing an order failed — `intermediary_id`, `address_id`, `invoice_format` had no column UPDATE grant (orders
  use column grants: add every new editable column to the grant). pgTAP `16_order_charges_mixed`, e2e `tests/e2e/order-charges.cjs`.

## Samsung price lists (Gabriel, Nov 4 2026)

- HKR also sells Samsung. `price_lists.brand` (enum `product_brand`: iphone | samsung, default iphone). ONE approved base per
  brand and ONE approved client list per account AND brand (unique index); versions, drafts and superseding count per brand, so
  a client that buys both has two separate lists that never replace each other. Files: `[code]_PL-SAMSUNG_yyyy-mm-dd`.
- Same engine: the client's RMA_c / Extra_c are computed the same way for both lists; prices editable per row, client price
  rules (keyed by model + GB, models never collide between brands) and adjustments work exactly as on iPhone lists.
  `price_list_create_draft(..., p_brand)`; the client list's base must be the same brand (trigger).
- Samsung names stay AS IN SAMSUNG'S FILE ("S24 Ultra", "NOTE 20 U 5G", "S25+"): `parseSamsungModel` only tidies spacing
  ("S22Ultra" → "S22 Ultra", "S23FE" → "S23 FE") and moves the model code (S921U) to the note, printed "S24 S921U".
- Brand of a model = its name (`src/lib/brands.ts` brandOf / SQL `brand_of()`): every iPhone model starts with "iPhone".
  `samsungKey` makes "S24 Ultra" = "Galaxy S24 Ultra" = "s24u" (search, Magic invoice creator, colours). Unit-tested in
  `src/lib/brands.test.ts` with every name of Gabriel's file (no prices: public repo).
- Battery options and CE marks never apply to Samsung: hidden on the order line, refused by trigger `order_lines_options`
  (23514); Samsung SKUs are battery_eligible = false. Official Samsung colours (incl. online-only) in `src/lib/orders/colors.ts`.
- Screens: Price lists = two base cards (iPhone · Samsung, `/price-lists/base?brand=samsung`) + "Client lists" tabs by brand
  (`?brand=`); account → Price lists = one section per brand (+ one Price rules card); order form searches both approved lists
  ("iPhone v3 · Samsung v1"); portal price list shows both. pgTAP `15_samsung_lists`, e2e `tests/e2e/samsung.cjs`.

## Dashboard, reports and queues (Phase 5, plan approved by Gabriel Nov 3 2026)

- Week and "today" = Hong Kong dates; the week starts Monday (`client_updates.week_start`).
- Dashboard widgets per brief §8 (RLS scopes bd to her accounts): open orders, pending shipment (Balance paid), payment overdue,
  unanswered WhatsApp, Thursday update, For the SD, alerts, RMAs pending shipment by intermediary (+ next Friday batch countdown:
  admin + specialist), sales this month vs last (admin; bd own accounts; not the specialist), leads by stage + 30-day change
  (admin, bd), credit-note spend issued+applied (admin). Promotion widgets come with Phase 6B.
- Alerts: NO deposit alert — a deposit is NEVER overdue (Gabriel, Nov 3 2026: orders are still taken after 20+ days; an order is
  only removed if the client never pays); "Deposit due" is a neutral to-do (board: amber, never red). Ready to ship > 2 days (balance); ETA passed; approved
  return-to-HK units of intermediary clients not batched on Thursday/Friday before the cut-off; RMA waiting > 2 days for evidence.
- Daily report (SOP P9 format exactly; "none" when empty): Open orders = Invoiced…Balance paid (stage words deposit pending /
  deposit received / in production / ready); ready to ship = Ready to ship + Balance paid; pending balances = Ready to ship without
  balance, "reminded dd-mmm (1st/2nd)" from `client_updates` kind balance_reminder ("I reminded the client today").
  RMA stage words: awaiting evidence / with SD / awaiting return / return in transit / received HK / credit pending.
  Email at `report_time` (18:00 HK, `weekdays` [1–5]) to active admin + specialist, sent by the every-minute wa-worker once a day
  (setting `last_daily_report`); nothing is sent until BREVO_API_KEY exists.
- Client updates: Thursday queue = accounts with an order Invoiced…Shipped or an open RMA, no `thursday` update this week; draft in
  the ACCOUNT LANGUAGE (Gabriel) with the 3 SOP lines; never promises (dates only "as given by Hong Kong"). RMA ask (Tue/Wed) =
  active/onboarding clients of each intermediary. "Mark as sent" logs it (undo same day by the author, or admin).
- Escalations ("For the SD", SOP P8/§3.5): anyone with account access prepares one (topic + the 9 SOP fields); admins get a bell
  (+ email with Brevo); only admin writes the decision / closes (trigger `escalations_guard`); the author is told. "Ask the SD"
  buttons on the account and order pages. Menu counter: admin = open escalations; others = Thursday updates still to send
  from the update day on.

## Client portal (/portal) — added by Gabriel Oct 27 2026 (not in the brief)

- Built together with Phase 4 (RMAs). Clients see: open orders, IMEIs, invoices of the order, terms and conditions,
  their current approved price list (Phase 6), pending RMAs and history of unresolved RMAs; and submit RMA requests
  per unit (IMEI, defect, evidence photos/videos) replacing the RMA Request Form xlsx (SOP P6 fields).
- IMEI not in the IMEIs shipped TO THAT ACCOUNT → warning, not a block (never reveal another client's IMEI).
- Languages: English + Spanish (default from the account language), like /apply.
- Login: email link (magic link) ONLY for users HKR created and authorised — no self sign-up
  (`shouldCreateUser: false`, Supabase sign-ups off; a portal user is created by admin/specialist from a contact).
  Clients get NO internal role: separate `portal_users` table, own layout, `is_staff()` stays false for them.
- Terms and conditions: an official document Gabriel will write (RMA return address, bank and USDT details,
  RMA procedure, responsibilities of HKR and of the client). Until it exists the page shows "coming soon".

## RMA rules (Phase 4, decided by Gabriel Oct 27 2026 from the templates)

- RMA number `<code>-RMA-NN` per account; credit note number **`<code>-CN-NN`** per account (overrides SOP P10 /
  brief "CN + invoice + seq").
- Resolution per unit = union of the RMA form and tracker lists: Return to HK · Repair credit (local) · Credit note ·
  Replacement (with next order) · Not covered (Pending until decided).
- Two statuses: the RMA case follows the brief flow (Requested → Form received → Verified → Approved → Awaiting
  return / Credit agreed → In batch → Received HK → Closed); each unit has the tracker unit status (Reported, Verified,
  Awaiting shipment, Shipped to HK, Received in HK, Returned to client, Credited, Rejected, Closed).
- Credit cap = invoice value × 1 % (SOP): above it → red warning; admin can still approve.
- Fault categories: the 12 of the RMA Request Form (see the project doc).
- Batch board (Gabriel approved the scheme Oct 30 2026): top of RMAs → EU batches shows the batches left to right by stage —
  1 Open (collecting, soonest cut-off first, label missing / missed cut-off alerts) → 2 Shipped to HK (days in transit, AWB) →
  3 Received in HK (last 90 days, "units still to resolve" = RMA not closed). Pure logic `src/lib/rmas/board.ts` (unit-tested);
  cards jump to the batch below.
- Orders board (built Nov 3 2026): Sales → "Orders board" (/sales/board) shows every order left to right by its 9 statuses,
  count + US$ + pcs per column, longest waiting on top, days in the stage (last status event) and what is missing
  (deposit due, proof to confirm, ETA pending/passed, balance due, IMEI/label missing, AWB). Filters (Gabriel, Nov 3):
  click a stage = only that status (?status=); CLOSED orders per month of closing (?month=YYYY-MM, default this month);
  every other status stays on the board until the order is closed.
  Pure logic `src/lib/orders/board.ts` (unit-tested); e2e `tests/e2e/order-board.cjs`.

## Client portal — technical rules (Oct 27 2026)

- Clients have NO app_role (profiles.role null) → every staff policy (is_staff, has_account_access) is false for them.
  They read ONLY through the portal_* views (no security_invoker on purpose, filtered by `portal_account_id()`, client-safe
  columns) and write ONLY through portal_create_rma / portal_add_evidence / portal_submit_rma / portal_check_imei.
  A view reading another security_invoker view would apply the client's RLS → compute from base tables instead.
- Logins are created only from Accounts → <account> → Client portal (admin + specialist): Auth admin createUser + portal_users.
  Sign-ups are OFF (`[auth] enable_signup = false`; `[auth.email] enable_signup` must stay TRUE or email sign-in dies).
  Hosted (done Oct 28 2026): "Allow new users to sign up" OFF; Site URL = https://hkr-system.vercel.app.
  Email template "Magic link" = templates/magic_link.html can only be edited AFTER custom SMTP (Brevo) is set up — pending.
- Sign-in: email link (needs custom SMTP on hosted — Supabase's built-in mailer only reaches team members) or
  "Copy sign-in link" (generateLink, 1 hour) sent by WhatsApp. Disabling a login also bans it in Auth.
- Evidence: client uploads to account-files/<account>/rmas/RMA-NN/ (storage policy portal_storage_can_upload, RMA ≤ verified).
- Portal shows order files of kinds INV-HK, INV-EU, IMEI, TRK*, POD, CN and RMA FORM/PRUEBAS; credit notes only when issued.

## Sales KPIs (Gabriel, Oct 27 2026)

- View `order_cycle` (orders ≥ Invoiced): processing time = deposit confirmed → shipped; cash cycle = invoice → fully paid
  (invoice date = the Invoiced status event, else order date); "to collect" = payable − confirmed payments of unpaid orders.
- /sales shows orders made (period), paid, PENDING DEPOSIT (Nov 17 2026: status Quoted with no confirmed deposit, count + US$ of
  deposits; link /orders?attention=quoted_deposit, also a tile on All orders), pending payment (today), to collect (USD + EUR), avg processing, avg cash cycle,
  average order (not for the specialist). The account page shows the same per client ("Orders at a glance").
- Account overview tiles (Gabriel, Nov 3–4 2026): Lifetime sales (Σ invoice totals ≥ Invoiced; not for the specialist), Lifetime
  gross margin (on the real cost; admin, bd own accounts via sales_orders; shown even at US$0), Sales · last 30 days and Gross
  margin · last 30 days (order_date in the last 30 HK days, same visibility), RMA units to send to HK (return-to-HK units waiting for a
  batch + in open batches, next cut-off, open RMAs), Credit notes still to give (approved − applied on invoices; also drafts
  waiting for the SD and RMA credits that have no credit note yet).
- /sales/mix: best models and configurations, price by model (admin also margin), prices accepted by each client vs the
  average. Price vs the list offered and "how much more we can charge" (SOP §5.3 R_c / Extra_c) come with Phase 6, admin only.

## Mobile (Gabriel, Oct 27 2026)

- Every screen must work at phone width (390 px): no page-level horizontal scroll (tables scroll inside their card),
  WhatsApp inbox shows the list first on phones. The portal RMA form keeps the send button sticky at the bottom.

## Open questions (ask before the phase that needs them)

- Phase 4 + portal: templates received Oct 27 2026 (structure in project doc `claude/HKR_phase4_templates.md`;
  originals NOT in this public repo). Still missing: the official terms document for the portal.

- Invoices: no Streamline FZE sample yet (its header uses the same layout until one arrives).

- WhatsApp (status Oct 27 2026): first HKR template `hkr_iphone14_eu_offer` (marketing, EN, fixed prices) PENDING at
  Meta → then test broadcast to lead "Test NL (Gabriel)" (EU, opt-in). Meta business verification submitted
  (~2 working days). Permanent system-user token waits for a second portfolio admin's approval. Change the webhook
  verify token (placeholder) in Supabase secrets and Meta together. Offer: a reusable template with variables for
  models/prices. Clean-up pending Gabriel's OK: Meta sample data (+16505551111 number, "test user name" chat/lead),
  the mistaken unverified NL number in the production account.
- WhatsApp: Meta v26 "usernames" can omit the phone number (`from`) for users who adopt a username — `wa_ingest`
  keys on the phone; revisit when Meta enables it widely.

- Which countries are "target countries" (+30)? Until filled in Settings, no lead reaches Tier A.
- Owner notification email for new form leads: needs an owner rule and the Brevo sender domain (SPF/DKIM).
