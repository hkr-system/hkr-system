// Leads → Outreach (Dec 10 2026, after `npm run db:reset`): start a block, work it with the keyboard, finish with the timed
// summary; the 72-hour rule keeps contacted leads out of the next queue; undo; the lead page logs contacts; "Not interested" is a
// hidden list; the import brings the broadcast history; roles.
// Work screen v2 (Dec 14 2026): W opens the chat, mark what was done (message and / or call, no contact, not on WhatsApp), status,
// note, Enter = Save (also inside the note; it never opens WhatsApp and never moves on), ← → previous / next lead with their
// previews, a saved record is opened and edited again (the contact keeps its time), the Interested panel, unsaved changes ask.
const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const PW = 'LocalDemo-2026!';
const DIR = process.env.SHOTS || '/tmp/outreach-shots';
fs.mkdirSync(DIR, { recursive: true });
const env = Object.fromEntries(fs.readFileSync(path.join(__dirname, '../../.env.local'), 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
let fail = 0;
const check = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fail++; };
const login = async (page, email) => {
  await page.goto(BASE + '/login'); await page.fill('#email', email); await page.fill('#password', PW);
  await page.click('button[type=submit]'); await page.waitForURL('**/dashboard');
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // a clean start: no sessions from an earlier run, and 40 demo leads with a broadcast history (invented companies,
  // phone numbers from ranges kept for examples)
  await admin.from('outreach_sessions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await admin.from('leads').delete().eq('source', 'Outreach demo');
  const REGIONS = [
    ['US', 'US', '+1305555', 12, 12], ['NL', 'EU', '+31612009', 12, 12], ['GB', 'EU', '+447700900', 13, 6], ['CO', 'LATAM', '+573005550', 13, 10],
  ];
  const demo = [];
  let k = 0;
  for (const [country, market, prefix, len, n] of REGIONS) {
    for (let i = 1; i <= n; i++) {
      k++;
      demo.push({
        company: `Outreach Demo ${country} ${String(i).padStart(2, '0')}`, country, market, source: 'Outreach demo',
        source_lists: `Demo broadcast list (${country})`, email: `demo-outreach-${String(k).padStart(2, '0')}@example.com`,
        phone_e164: prefix + String(i).padStart(len - prefix.length, '0'),
        whatsapp_status: k % 13 === 0 ? 'no' : k % 3 === 0 ? 'business' : 'yes', language: market === 'LATAM' ? 'es' : 'en',
      });
    }
  }
  const { data: made, error: seedError } = await admin.from('leads').insert(demo).select('id, email');
  if (seedError) throw new Error(seedError.message);
  const daysAgo = (d) => new Date(Date.now() - d * 86400_000).toISOString();
  const history = [];
  for (const l of made) {
    const n = Number(l.email.match(/(\d+)@/)[1]);
    const add = (days, outcome = null) => history.push({ lead_id: l.id, kind: 'contact', channel: 'whatsapp', occurred_at: daysAgo(days), body: 'WhatsApp broadcast (demo history)', user_id: null, outcome });
    if (n % 5 !== 0) add(9 + (n % 7));                 // a first broadcast (every 5th lead was never contacted)
    if (n % 5 !== 0 && n % 2 === 0) add(4 + (n % 3));  // a second one for half of them
    if ([3, 14, 27].includes(n)) add(4, 'interested'); // in conversation, due for a follow-up
    if (n === 19) add(5, 'qualified');
    if (n === 33) add(6, 'follow_up');
    if (n === 8) add(0, 'interested');                 // in conversation but contacted today: must NOT come out
    if (n === 11) add(3, 'not_interested');            // closed
  }
  history.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const { error: histError } = await admin.from('lead_events').insert(history);
  if (histError) throw new Error(histError.message);

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
  // the chats are opened with wa.me links: keep them instead of really opening WhatsApp
  await ctx.addInitScript(() => {
    window.__opened = [];
    window.open = (url) => { window.__opened.push(String(url)); return null; };
    try { localStorage.setItem('hkr-outreach-prefs', JSON.stringify({ mode: 'web', prefill: true })); } catch {}
  });
  const p = await ctx.newPage();
  await login(p, 'gabriel.demo@hk-refurbished-stock.com');

  // ---- start screen
  await p.goto(BASE + '/leads/outreach');
  await p.waitForSelector('[data-testid=outreach-start]');
  check((await p.locator('[data-testid=region-table] tbody tr').count()) >= 4, 'start: the table shows where each region stands');
  await p.click('[data-testid=region-US]');
  await p.click('label:has-text("Other")');
  await p.fill('input[name=size_other]', '5');
  await p.fill('#outreach-message', 'Hi! *HKR price list* today 👋');
  const preview = await p.textContent('[data-testid=queue-preview]');
  check(/=\s*5\s*leads/.test(preview.replace(/\s+/g, ' ')), `start: the preview says 5 leads (${preview.trim()})`);
  await p.screenshot({ path: `${DIR}/1-start.png`, fullPage: true });
  await p.click('[data-testid=start-outreach]');
  await p.waitForSelector('[data-testid=outreach-workspace]');
  const sessionId = p.url().split('/').pop();

  const { data: items } = await admin.from('outreach_session_leads').select('id, lead_id, position, is_hot').eq('session_id', sessionId).order('position');
  check(items.length === 5, 'queue: 5 leads');
  const hotFirst = items.findIndex((i) => !i.is_hot);
  check(items[0].is_hot && items.slice(hotFirst < 0 ? items.length : hotFirst).every((i) => !i.is_hot), 'queue: hot leads come first');
  const { data: queued } = await admin.from('leads').select('id, last_contact_at, outreach_status, phone_e164').in('id', items.map((i) => i.lead_id));
  const cutoff = Date.now() - 72 * 3600_000;
  check(queued.every((l) => !l.last_contact_at || Date.parse(l.last_contact_at) <= cutoff), 'queue: nobody contacted in the last 72 hours');
  const today = await admin.from('leads').select('id').eq('email', 'demo-outreach-08@example.com').single();
  check(!items.some((i) => i.lead_id === today.data.id), 'queue: the hot lead contacted today is not in it');

  // ---- work screen: what was done → Save (stays and shows the record) → Next
  const progress = async () => (await p.textContent('[data-testid=progress]')).replace(/\s/g, '');
  const company = async () => (await p.textContent('[data-testid=lead-company]')).trim();
  const chats = () => p.evaluate(() => window.__opened);
  const pressed = (id) => p.getAttribute(`[data-testid=${id}]`, 'aria-pressed');
  check((await progress()) === '0/5', 'work: progress 0 / 5');
  await p.screenshot({ path: `${DIR}/2-work.png`, fullPage: true });
  const phoneOf = (i) => queued.find((l) => l.id === items[i].lead_id).phone_e164.replace(/\D/g, '');
  const first = await company();
  await p.keyboard.press('Enter'); // nothing marked yet
  await pause(300);
  let opened = await chats();
  check(opened.length === 0 && (await progress()) === '0/5', 'work: Enter with nothing marked opens no chat and saves nothing');
  await p.keyboard.press('w'); // open the chat of lead 1 (hot)
  await pause(300);
  opened = await chats();
  check(opened.length === 1 && opened[0] === `https://wa.me/${phoneOf(0)}`, 'work: W opens the chat; a hot lead opens without the broadcast text');
  check((await p.evaluate(() => navigator.clipboard ? 'ok' : 'none')) === 'ok', 'work: clipboard available');
  check((await pressed('action-sent')) === 'true' && (await p.locator('[data-testid=unsaved]').count()) === 1,
    'work: opening the chat marks "WhatsApp message sent" and the screen says it is not saved yet');
  await pause(500);
  await p.keyboard.press('Enter'); // Save
  await p.waitForSelector('[data-testid=saved-line]');
  check((await progress()) === '1/5' && (await company()) === first, 'save: Enter saves, shows the record as saved and STAYS on the lead');
  check((await chats()).length === 1, 'save: no chat opens by itself');
  const nextPreview = await p.textContent('[data-testid=next-lead]');
  await p.keyboard.press('ArrowRight');
  await pause(250);
  const second = await company();
  check(second !== first && nextPreview.includes(second) && (await p.textContent('[data-testid=prev-lead]')).includes(first)
    && (await p.textContent('[data-testid=position]')).replace(/\s+/g, ' ').trim() === '2 of 5',
    'player: → goes to the next lead; the previous and the next lead are shown at its sides');
  await p.keyboard.press('w');
  await pause(300);
  opened = await chats();
  const secondUrl = opened[1] || '';
  check(opened.length === 2 && secondUrl.startsWith(`https://wa.me/${phoneOf(1)}`), 'work: W opens the chat of lead 2');
  if (!items[1].is_hot) check(secondUrl.includes('?text=Hi!%20*HKR%20price%20list*'), 'work: a cold lead opens with the message written');
  await p.keyboard.press('c'); // …and a call to the same lead: both stay marked
  check((await pressed('action-sent')) === 'true' && (await pressed('action-call')) === 'true', 'message + call: both can be marked for the same lead');
  await p.keyboard.press('3'); // Interested
  await p.keyboard.press('n');
  await p.keyboard.type('Wants the list today');
  await p.keyboard.press('Enter'); // Enter INSIDE the note
  await p.waitForSelector('[data-testid=saved-line]');
  await pause(300);
  check((await chats()).length === 2, 'note: Enter in the note saves it and does NOT open WhatsApp');
  const line2 = await p.textContent('[data-testid=saved-line]');
  check((await company()) === second && line2.includes('WhatsApp message + call') && line2.includes('Interested') && line2.includes('Wants the list today'),
    'note: the lead stays on screen with its record — message + call · Interested · the note');
  check((await p.textContent('[data-testid=interested-panel]')).includes(second) && (await p.textContent('[data-testid=interested-panel]')).includes('(1)'),
    'Interested: the lead saved as Interested is listed on the same screen');
  await p.screenshot({ path: `${DIR}/3-work-saved.png`, fullPage: true });
  await p.keyboard.press('Escape'); // out of the note box
  await p.click('[data-testid=next-lead]');
  await pause(250);
  await p.keyboard.press('c'); // a call, with a note
  await p.keyboard.press('n');
  await p.keyboard.type('Asked for 14 Pro prices');
  await p.keyboard.press('Enter');
  await p.waitForSelector('[data-testid=saved-line]');
  check((await p.textContent('[data-testid=saved-line]')).includes('Call made') && (await chats()).length === 2, 'call: "Call made" + note saved without opening WhatsApp');
  await p.keyboard.press('Escape');
  await p.keyboard.press('ArrowRight');
  await pause(250);
  await p.keyboard.press('s'); // no contact
  await p.keyboard.press('Enter');
  await p.waitForSelector('[data-testid=saved-line]');
  await p.keyboard.press('ArrowRight');
  await pause(250);
  await p.keyboard.press('x'); // not on WhatsApp
  await p.keyboard.press('Enter');
  await p.waitForSelector('[data-testid=all-done]');
  check((await progress()) === '5/5' && (await p.isDisabled('[data-testid=next-lead]')), 'work: 5 / 5 saved; no next lead after the last one');
  await pause(900);

  // ---- edit a saved record without leaving the screen
  const third = await admin.from('outreach_session_leads').select('id, event_id').eq('session_id', sessionId).eq('position', 3).single();
  const { data: ev3 } = await admin.from('lead_events').select('occurred_at').eq('id', third.data.event_id).single();
  await p.click('[data-testid=prev-lead]'); await pause(200);
  await p.click('[data-testid=prev-lead]'); await pause(200);
  const thirdName = await company();
  check((await p.inputValue('[data-testid=lead-note]')) === 'Asked for 14 Pro prices' && (await pressed('action-call')) === 'true',
    'edit: Previous opens the lead with what was saved (call + note)');
  await p.fill('[data-testid=lead-note]', 'Asked for 14 Pro prices — call back Friday');
  await p.keyboard.press('Escape');
  check((await p.textContent('[data-testid=unsaved]')).includes('Changes not saved yet'), 'edit: the screen says the changes are not saved yet');
  await p.click('[data-testid=next-lead]');
  await p.waitForSelector('[data-testid=leave-bar]');
  check((await company()) === thirdName, 'edit: leaving with changes not saved asks first (nothing is lost, nothing moves)');
  await p.screenshot({ path: `${DIR}/3-work-last.png`, fullPage: true });
  await p.click('[data-testid=leave-save]');
  await pause(1000);
  check((await company()) !== thirdName && (await progress()) === '5/5', 'edit: "Save and go" saves the change and moves on');
  const { data: ev3b } = await admin.from('outreach_session_leads').select('event_id, lead_events!outreach_session_leads_event_id_fkey(occurred_at, body)').eq('id', third.data.id).single();
  check(ev3b.lead_events && ev3b.lead_events.occurred_at === ev3.occurred_at && ev3b.lead_events.body === 'Call made — Asked for 14 Pro prices — call back Friday',
    'edit: the call keeps the time at which it happened, with the new note');

  const { data: after } = await admin.from('outreach_session_leads').select('position, result, status_set, note, lead_id').eq('session_id', sessionId).order('position');
  check(after.map((a) => a.result).join(',') === 'sent,sent_call,call,skipped,no_whatsapp', `saved results: ${after.map((a) => a.result).join(',')}`);
  check(after[1].status_set === 'interested' && after[1].note === 'Wants the list today' && after[2].note === 'Asked for 14 Pro prices — call back Friday',
    'saved: status and note of lead 2, edited note of lead 3');
  const { data: l2 } = await admin.from('leads').select('outreach_status, stage, last_contact_at').eq('id', after[1].lead_id).single();
  check(l2.outreach_status === 'interested' && l2.stage !== 'New' && l2.stage !== 'Contacted' && Date.now() - Date.parse(l2.last_contact_at) < 120000,
    `lead 2: Interested, stage ${l2.stage}, contacted now`);
  const { data: l5 } = await admin.from('leads').select('whatsapp_status').eq('id', after[4].lead_id).single();
  check(l5.whatsapp_status === 'no', 'lead 5: marked as not on WhatsApp');
  const { count: evs } = await admin.from('lead_events').select('id', { count: 'exact', head: true }).eq('session_id', sessionId).eq('kind', 'contact');
  check(evs === 4, 'history: 4 contacts logged (2 messages + 2 calls: lead 2 got both) — the edit did not log the call twice');
  const { data: ch2 } = await admin.from('lead_events').select('channel').eq('session_id', sessionId).eq('lead_id', after[1].lead_id).eq('kind', 'contact');
  check(ch2.map((e) => e.channel).sort().join(',') === 'call,whatsapp', 'lead 2: a WhatsApp message and a call in its history');

  // ---- summary
  await p.click('[data-testid=all-done] button');
  await p.waitForSelector('[data-testid=outreach-summary]');
  const sum = (await p.textContent('[data-testid=outreach-summary]')).replace(/\s+/g, ' ');
  check(sum.includes('5 / 5') && sum.includes('Time worked') && /Messages sent\s*2/.test(sum) && sum.includes('2 calls'), 'summary: 5 / 5, time worked, 2 messages and 2 calls');
  check((await p.textContent('[data-testid=summary-status]')).includes('Interested'), 'summary: classification by status');
  await p.screenshot({ path: `${DIR}/4-summary.png`, fullPage: true });
  const { data: sess } = await admin.from('outreach_sessions').select('status, finished_at').eq('id', sessionId).single();
  check(sess.status === 'finished' && !!sess.finished_at, 'session closed with its end time');

  // ---- next queue: the leads contacted a minute ago do not come back; undo works
  await p.goto(BASE + '/leads/outreach');
  await p.waitForSelector('[data-testid=sessions-table]');
  check((await p.textContent('[data-testid=sessions-table]')).includes('5 / 5'), 'history: the session is listed with 5 / 5');
  await p.click('[data-testid=region-US]');
  await p.click('label:has-text("Other")');
  await p.fill('input[name=size_other]', '4');
  await p.click('[data-testid=start-outreach]');
  await p.waitForSelector('[data-testid=outreach-workspace]');
  const s2 = p.url().split('/').pop();
  const { data: items2 } = await admin.from('outreach_session_leads').select('id, lead_id').eq('session_id', s2).order('position');
  const contactedIds = after.filter((a) => a.result === 'sent' || a.result === 'call').map((a) => a.lead_id);
  check(!items2.some((i) => contactedIds.includes(i.lead_id)), 'next queue: nobody contacted in the first session comes out');
  check(!items2.some((i) => i.lead_id === after[4].lead_id), 'next queue: the number without WhatsApp is out');
  await p.keyboard.press('w'); await pause(400); await p.keyboard.press('Enter'); await pause(800);
  check((await progress()) === '1/4', 'second session: 1 / 4');
  await p.keyboard.press('u'); await pause(900);
  check((await progress()) === '0/4' && (await p.locator('[data-testid=saved-line]').count()) === 0, 'undo this record: back to 0 / 4, the lead is not worked again');
  const { data: undone } = await admin.from('outreach_session_leads').select('result, event_id').eq('id', items2[0].id).single();
  const { count: ev2 } = await admin.from('lead_events').select('id', { count: 'exact', head: true }).eq('session_id', s2);
  check(undone.result === 'pending' && ev2 === 0, 'undo: the contact was taken out of the history');

  // another user starts a queue meanwhile: no lead in common
  const { data: arslan } = await admin.from('profiles').select('user_id').eq('email', 'arslan.demo@hk-refurbished-stock.com').single();
  const ctx2 = await b.newContext({ viewport: { width: 1360, height: 900 } });
  const p2 = await ctx2.newPage();
  await login(p2, 'arslan.demo@hk-refurbished-stock.com');
  await p2.goto(BASE + '/leads/outreach');
  await p2.waitForSelector('[data-testid=outreach-start]');
  await p2.click('[data-testid=region-US]');
  await p2.click('label:has-text("Other")');
  await p2.fill('input[name=size_other]', '4');
  await p2.click('[data-testid=start-outreach]');
  await p2.waitForSelector('[data-testid=outreach-workspace]');
  const { data: his } = await admin.from('outreach_session_leads').select('lead_id, outreach_sessions!inner(user_id, status)').eq('outreach_sessions.user_id', arslan.user_id).eq('outreach_sessions.status', 'active');
  check(his.length > 0 && !his.some((h) => items2.some((i) => i.lead_id === h.lead_id)), 'two users at once: no lead in both queues');
  await p2.goto(BASE + `/leads/outreach/${s2}`);
  check((await p2.locator('[data-testid=outreach-workspace]').count()) === 0, 'a bd user cannot open someone else\'s session');
  await p2.goto(BASE + '/leads/outreach');
  check((await p2.locator('[data-testid=sessions-table] tbody tr').count()) === 1, 'a bd user sees only her own sessions');
  await ctx2.close();
  // moving on after every Save is a choice, off unless ticked
  check(!(await p.isChecked('[data-testid=auto-advance]')), 'Save does not move to the next lead unless asked');
  const s2first = await company();
  await p.check('[data-testid=auto-advance]');
  await p.keyboard.press('s'); await p.keyboard.press('Enter'); await pause(800);
  check((await company()) !== s2first && (await progress()) === '1/4', 'with "After Save, go to the next lead" ticked, Save moves on');
  await p.uncheck('[data-testid=auto-advance]');
  await p.click('[data-testid=finish-session]');
  await p.waitForSelector('[data-testid=outreach-summary]');

  // ---- lead page: log a contact, Not interested goes to the hidden list
  const target = after[0].lead_id;
  await p.goto(BASE + `/leads/${target}`);
  await p.waitForSelector('[data-testid=contact-history]');
  check((await p.textContent('[data-testid=contact-history]')).includes('WhatsApp broadcast sent'), 'lead page: the contact history shows the broadcast');
  await p.selectOption('[data-testid=contact-logger] select[name=status]', 'not_interested');
  await p.fill('[data-testid=contact-logger] input[name=note]', 'Only buys new');
  await p.click('[data-testid=log-call]');
  await p.waitForSelector('[data-testid=contact-logger] :text("Saved.")');
  await p.reload(); await p.waitForSelector('[data-testid=contact-history]');
  check((await p.textContent('[data-testid=contact-history]')).includes('Call made — Only buys new'), 'lead page: the call and its note are in the history');
  await p.screenshot({ path: `${DIR}/5-lead.png`, fullPage: true });
  const { data: ni } = await admin.from('leads').select('company, outreach_status, stage, lost_reason').eq('id', target).single();
  check(ni.outreach_status === 'not_interested' && ni.stage === 'Lost' && ni.lost_reason === 'Not interested', 'Not interested → stage Lost with that reason');
  await p.goto(BASE + `/leads/list?q=${encodeURIComponent(ni.company)}`);
  await p.waitForSelector('[data-testid=leads-table]');
  check((await p.locator(`[data-testid=leads-table] a:has-text("${ni.company}")`).count()) === 0, 'All leads: Not interested is hidden');
  await p.goto(BASE + `/leads/list?status=not_interested&q=${encodeURIComponent(ni.company)}`);
  await p.waitForSelector('[data-testid=leads-table]');
  check((await p.locator(`[data-testid=leads-table] a:has-text("${ni.company}")`).count()) === 1, 'All leads: shown when the Not interested list is asked for');
  const { data: cand } = await admin.rpc('outreach_overview');
  check(Array.isArray(cand) || cand === null, 'overview rpc answers');

  // ---- import a broadcast list with its history
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Leads');
  ws.addRow(['Company', 'Contact name', 'Country', 'Phone', 'On WhatsApp', 'Lists', 'Broadcast dates']);
  ws.addRow(['Import Test Movil', 'Ana Test', 'CO', '+573005559901', 'Sí (Business)', 'Demo list A | Demo list B', '2026-11-25; 2026-12-03']);
  ws.addRow(['Import Test Nuevo', '', 'CO', '+573005559902', 'Sí', 'Demo list A', '']);
  const file = path.join(DIR, 'outreach-import.xlsx');
  await wb.xlsx.writeFile(file);
  await admin.from('leads').delete().in('phone_e164', ['+573005559901', '+573005559902']);
  await p.goto(BASE + '/leads/import');
  await p.waitForSelector('#file'); await pause(2500); // the page streams in: wait until the form is live
  await p.setInputFiles('#file', file);
  await p.waitForSelector('text=3. Match the columns');
  await p.fill('#source', 'Broadcast list test');
  await p.click('button:has-text("4. Preview")');
  await p.waitForSelector('[data-testid=import-preview]');
  await p.click('button:has-text("Import 2 new")');
  await p.waitForSelector('[data-testid=import-result]');
  const { data: imp } = await admin.from('leads').select('id, stage, outreach_status, whatsapp_status, source_lists, last_contact_at').eq('phone_e164', '+573005559901').single();
  check(imp.stage === 'Contacted' && imp.outreach_status === 'no_response' && imp.whatsapp_status === 'business' && imp.source_lists === 'Demo list A | Demo list B',
    'import: contacted lead = No response, WhatsApp Business, lists kept');
  check(imp.last_contact_at && imp.last_contact_at.startsWith('2026-12-03T18:00'), `import: last contact = 3 Dec 12:00 El Salvador (${imp.last_contact_at})`);
  const { count: hist } = await admin.from('lead_events').select('id', { count: 'exact', head: true }).eq('lead_id', imp.id).eq('kind', 'contact');
  check(hist === 2, 'import: 2 broadcasts in the history');
  const { data: fresh } = await admin.from('leads').select('stage, outreach_status, last_contact_at').eq('phone_e164', '+573005559902').single();
  check(fresh.stage === 'New' && fresh.outreach_status === null && fresh.last_contact_at === null, 'import: a lead without dates is new, never contacted');
  await admin.from('leads').delete().in('phone_e164', ['+573005559901', '+573005559902']);

  // ---- the account specialist has no Outreach
  const ctx3 = await b.newContext();
  const p3 = await ctx3.newPage();
  await login(p3, 'atreyi.demo@hk-refurbished-stock.com');
  await p3.goto(BASE + '/leads/outreach');
  await p3.waitForSelector('[data-testid=no-access]');
  check(true, 'account specialist: no access to Outreach');

  await b.close();
  console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
