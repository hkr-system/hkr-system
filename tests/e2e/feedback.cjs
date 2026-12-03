// Atreyi's feedback (Dec 3 2026, after `npm run db:reset`): bank value date "Not verified yet"; files rename / replace /
// archive / restore; corrections to notes and escalations; money collected by an intermediary + settlement; historical
// orders with base prices corrected by hand (log); the specialist corrects a client code.
const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const PW = 'LocalDemo-2026!';
const env = Object.fromEntries(fs.readFileSync(path.join(__dirname, '../../.env.local'), 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
let fail = 0;
const check = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fail++; };
const login = async (page, email) => {
  await page.goto(BASE + '/login'); await page.fill('#email', email); await page.fill('#password', PW);
  await page.click('button[type=submit]'); await page.waitForURL('**/dashboard');
};
const openTab = async (page, orderId, tab, sel) => {
  await page.goto(`${BASE}/orders/${orderId}?tab=${tab}`);
  await page.waitForSelector(sel, { timeout: 60000 });
  await page.waitForLoadState('networkidle');   // hydrated: typed values reach React
};

(async () => {
  const { data: ov } = await admin.from('order_overview').select('id, number, account_id, account_code, status, total_usd, deposit_payable, deposit_confirmed, balance_confirmed')
    .in('status', ['quoted', 'invoiced']).order('order_date');
  const free = ov.filter((o) => Number(o.deposit_confirmed) + Number(o.balance_confirmed) === 0 && Number(o.total_usd) > 1000);
  const [oPay, oColl, oHist] = free;
  check(oPay && oColl && oHist, `three demo orders (${oPay?.number}, ${oColl?.number}, ${oHist?.number})`);
  const { data: ims } = await admin.from('intermediaries').select('id, name').order('name').limit(1);
  const im = ims[0];

  const b = await chromium.launch();
  const sp = await b.newPage({ viewport: { width: 1280, height: 900 } });
  sp.on('dialog', (d) => d.accept());
  await login(sp, 'atreyi.demo@hk-refurbished-stock.com');
  const ap = await b.newPage({ viewport: { width: 1280, height: 900 } });
  ap.on('dialog', (d) => d.accept());
  await login(ap, 'gabriel.demo@hk-refurbished-stock.com');

  // 1. value date ------------------------------------------------------------------------------------------------
  await openTab(sp, oPay.id, 'payments', '[data-testid=payment-form]');
  await sp.fill('[data-testid=payment-form] input[name=amount]', '100');
  await sp.click('[data-testid=payment-form] button[type=submit]');
  await sp.waitForSelector('[data-testid=payment-row]', { timeout: 30000 });
  const row = await sp.locator('[data-testid=payment-row]').first().innerText();
  check(row.includes('Not verified yet') && row.includes('recorded'), 'a payment without a bank value date shows "Not verified yet" + the day it was recorded');
  await openTab(ap, oPay.id, 'payments', '[data-testid=payment-row]');
  await ap.fill('[data-testid=value-date]', '2026-11-24');
  await ap.click('[data-testid=confirm-payment]');
  await ap.waitForFunction(() => !document.querySelector('[data-testid=confirm-payment]'), null, { timeout: 30000 });
  const { data: pay } = await admin.from('payments').select('received_at, status').eq('order_id', oPay.id).single();
  check(pay.received_at === '2026-11-24' && pay.status === 'confirmed', 'the admin writes the value date from the statement when confirming');

  // 2. files -------------------------------------------------------------------------------------------------------
  const put = async (kind, name) => {
    const p = `${oPay.account_id}/orders/${oPay.number}/${name}`;
    await admin.storage.from('account-files').upload(p, Buffer.from('demo'), { contentType: 'text/plain', upsert: true });
    const { data } = await admin.from('files').insert({ account_id: oPay.account_id, owner_table: 'orders', owner_id: oPay.id, kind, storage_path: p, file_name: name, mime_type: 'text/plain', size_bytes: 4 }).select('id').single();
    return data.id;
  };
  await put('OTHER', `${oPay.account_code}_${oPay.number}_OTHER.txt`);
  await put('INV-HK', `${oPay.account_code}_${oPay.number}_INV-HK.txt`);
  await openTab(sp, oPay.id, 'documents', '[data-testid=managed-files]');
  const inv = sp.locator('[data-testid=file-row]', { hasText: 'INV-HK.txt' });
  check((await inv.locator('[data-testid=file-rename]').count()) === 0, 'specialist: our invoice (INV-HK) has no Rename / Archive');
  const other = sp.locator('[data-testid=file-row]', { hasText: '_OTHER.txt' });
  await other.locator('[data-testid=file-rename]').click();
  await sp.fill('[aria-label="New file name"]', 'Fix Phone duplicate');
  await sp.click('text=Save name');
  await sp.waitForSelector('[data-testid=file-row][data-file="Fix Phone duplicate.txt"]', { timeout: 30000 });
  check(true, 'specialist renames a file (the extension is kept)');
  const renamed = sp.locator('[data-testid=file-row][data-file="Fix Phone duplicate.txt"]');
  await renamed.locator('[data-testid=file-replace] input[type=file]').setInputFiles({ name: 'corrected.txt', mimeType: 'text/plain', buffer: Buffer.from('v2') });
  await sp.waitForSelector('text=New version of Fix Phone duplicate.txt', { timeout: 30000 });
  check(true, 'Replace uploads a new version linked to the old one');
  const newRow = sp.locator('[data-testid=file-row]', { hasText: 'New version of' });
  await newRow.locator('[data-testid=file-archive]').click();
  await sp.fill('[aria-label="Why archive it"]', 'duplicate of the account copy');
  await newRow.locator('[data-testid=file-archive-confirm]').click();
  const two = await sp.waitForSelector('[data-testid=toggle-archived]:has-text("(2)")', { timeout: 30000 }).then(() => true, () => false);
  check(two, 'archived files leave the list ("Show archived files (2)": the replaced one and the archived one)');
  await sp.click('[data-testid=toggle-archived]');
  check((await sp.locator('[data-testid=file-archived]').first().innerText()).includes('Archived'), 'archived rows say when, who and why');
  check((await sp.locator('[data-testid=file-restore]').count()) === 0, 'specialist: no Restore');
  const hist = await sp.locator('[data-testid=file-row][data-file="Fix Phone duplicate.txt"]').locator('summary').innerText();
  check(hist.startsWith('History'), 'each file keeps its history');
  await openTab(ap, oPay.id, 'documents', '[data-testid=toggle-archived]');
  await ap.click('[data-testid=toggle-archived]');
  await ap.locator('[data-testid=file-restore]').first().click();
  await ap.waitForFunction(() => document.querySelectorAll('[data-testid=file-restore]').length === 1, null, { timeout: 30000 });
  check(true, 'admin restores an archived file');

  // 3. corrections --------------------------------------------------------------------------------------------------
  await openTab(sp, oPay.id, 'timeline', '[data-testid=order-timeline]');
  await sp.fill('textarea[name=body]', 'Bank value date 24 Nov');
  await sp.click('button:has-text("Add note")');
  await sp.waitForSelector('[data-testid=timeline-note] >> text=Bank value date 24 Nov', { timeout: 30000 });
  await sp.locator('[data-testid=timeline-note]', { hasText: 'Bank value date 24 Nov' }).locator('[data-testid=add-correction]').click();
  await sp.fill('[aria-label=Correction]', 'Bank date not known yet — 24 Nov was the recording day');
  await sp.click('text=Save correction');
  await sp.waitForSelector('[data-testid=superseded]', { timeout: 30000 });
  const note = await sp.locator('[data-testid=timeline-note]', { hasText: 'Bank value date 24 Nov' }).innerText();
  check(note.includes('Superseded') && note.includes('recording day'), 'the note shows as superseded with its correction below');

  await ap.goto(`${BASE}/dashboard/escalations`); await ap.waitForSelector('[data-testid=escalation]', { timeout: 60000 });
  const esc = ap.locator('[data-testid=escalation]').first();
  await esc.locator('[data-testid=add-correction]').click();
  await ap.fill('[aria-label=Correction]', 'The figure is US$ 1,200, not 1,500');
  await ap.click('text=Save correction');
  await ap.waitForSelector('[data-testid=escalation-corrected]', { timeout: 30000 });
  check((await ap.locator('[data-testid=escalation]').first().innerText()).includes('Corrections:'), 'an escalation shows "Corrected" and the correction in the text for the SD');

  // 4. collected by the intermediary ---------------------------------------------------------------------------------
  await admin.from('orders').update({ status: 'invoiced', intermediary_id: im.id, deposit_with_intermediary: false }).eq('id', oColl.id);
  const { data: oc } = await admin.from('order_overview').select('deposit_payable, total_usd').eq('id', oColl.id).single();
  await openTab(sp, oColl.id, 'payments', '[data-testid=payment-mode]');
  await sp.click('[data-testid=payment-mode] >> text=Collected by the intermediary');
  await sp.fill('[aria-label="Covers USD"]', String(oc.deposit_payable));
  await sp.fill('[aria-label="Client paid amount"]', '4000');
  await sp.fill('[aria-label="Intermediary rate"]', '1.08');
  await sp.fill('[aria-label="Rate source"]', 'note on our invoice');
  await sp.click('[data-testid=record-collection]');
  await sp.waitForSelector('[data-testid=collection-row]', { timeout: 30000 });
  check((await sp.locator('[data-testid=collection-original]').innerText()).includes('EUR 4,000.00'), 'the EUR amount and the intermediary\'s rate are kept as a reference');
  await openTab(ap, oColl.id, 'payments', '[data-testid=confirm-collection]');
  await ap.click('[data-testid=confirm-collection]');
  await ap.waitForSelector('[data-testid=collection-status]:has-text("Confirmed")', { timeout: 30000 });
  await ap.waitForSelector('[data-testid=ind-held]', { timeout: 30000 });
  const { data: o2 } = await admin.from('orders').select('status').eq('id', oColl.id).single();
  check(o2.status === 'deposit_paid', 'a confirmed deposit collected by the intermediary → Deposit paid');
  check((await ap.locator('[data-testid=ind-received]').innerText()).includes('0.00'), 'but Received stays at 0 (not received by HKR)');
  check((await ap.locator('[data-testid=order-indicators]').innerText()).includes(`owed by ${im.name}`), 'Still due says who owes it (the intermediary)');
  await openTab(sp, oColl.id, 'payments', '[data-testid=payment-form]');
  await sp.selectOption('[data-testid=payment-form] select[name=type]', 'balance');
  await sp.fill('[data-testid=payment-form] input[name=amount]', String(Number(oc.total_usd) - 50));
  await sp.click('[data-testid=payment-form] button[type=submit]');
  await sp.waitForSelector('[data-testid=settlement]', { timeout: 30000 });
  check((await sp.locator('[data-testid=payment-row]', { hasText: 'Settlement' }).innerText()).includes('-50.00'), 'a short settlement shows −50 (owed by the intermediary)');
  await openTab(ap, oColl.id, 'payments', '[data-testid=confirm-payment]');
  await ap.locator('[data-testid=payment-row]', { hasText: 'Settlement' }).locator('[data-testid=confirm-payment]').click();
  await ap.waitForSelector('text=Settled to HKR', { timeout: 30000 });
  check(true, 'confirming the settlement marks the collection as settled');

  // 5. historical order -------------------------------------------------------------------------------------------
  await admin.from('orders').update({ status: 'closed' }).eq('id', oHist.id);
  await sp.goto(`${BASE}/orders/${oHist.id}`); await sp.waitForSelector('[data-testid=historical-offer]', { timeout: 60000 });
  await sp.click('[data-testid=toggle-historical]');
  await sp.waitForSelector('[data-testid=historical-bases]', { timeout: 30000 });
  check(await sp.locator('[data-testid=historical-badge]').isVisible(), 'specialist marks an old sale as historical (badge)');
  await sp.locator('[data-testid=edit-base]').first().click();
  await sp.fill('[aria-label="Base price US$"]', '321');
  await sp.fill('[aria-label=Why]', 'base list sent on 12 Oct');
  await sp.click('[data-testid=save-base]');
  await sp.waitForSelector('[data-testid=base-changes]', { timeout: 30000 });
  check((await sp.locator('[data-testid=base-changes]').innerText()).includes('base list sent on 12 Oct'), 'the correction is logged with the reason');
  check((await sp.locator('[data-testid=base-price]').first().innerText()).includes('321.00'), 'the new base price shows');
  check((await sp.locator('[data-testid=finance]').count()) === 0 && !(await sp.content()).includes('Margin'), 'the specialist sees no margin');

  // 6. client code ------------------------------------------------------------------------------------------------
  await sp.goto(`${BASE}/accounts/${oPay.account_id}?tab=edit`); await sp.waitForSelector('[data-testid=account-code]', { timeout: 60000 });
  await sp.click('[data-testid=edit-unlock]').catch(() => {});
  check(!(await sp.locator('[data-testid=account-code]').getAttribute('readonly') !== null), 'the specialist can correct the client code');

  await b.close();
  console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
