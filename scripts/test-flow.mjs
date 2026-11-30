/* End-to-end test of the Profile Check flow, run against the real /api handlers.

   External services (Supabase, Stripe, Paystack, Resend, TinEye, Brave) are replaced
   by in-memory fakes (scripts/mock-services.mjs) that follow their real APIs, so this
   needs no keys and costs nothing. Platform probes are faked too unless you pass
   --live, which sends them to the real sites.

   Usage:  npm test             (fully offline)
           npm test -- --live   (real platform probes)
*/

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { MOCK_ENV, installMocks, stripeWebhook, paystackWebhook } from './mock-services.mjs';

const LIVE = process.argv.includes('--live');
const ORIGIN = 'http://localhost:3000';

Object.assign(process.env, MOCK_ENV);
const mocks = installMocks({ live: LIVE });
const { db, bucket, emails, stripeCalls, paystackCalls, formspree } = mocks;
const leadPosts = () => formspree.filter(f => f.body.source === 'Profile Check lead');
const scanPosts = () => formspree.filter(f => f.body.source === 'Profile Check scan');

/* ═════════ handlers ═════════ */

const scan = await import('../api/scan.js');
const checkout = await import('../api/checkout.js');
const webhook = await import('../api/webhook.js');
const status = await import('../api/status.js');
const lead = await import('../api/lead.js');
const health = await import('../api/health.js');
const report = await import('../api/report.js');
const admin = await import('../api/admin.js');
const cron = await import('../api/cron-cleanup.js');
const { SETTINGS } = await import('../api/_config/settings.js');

function req(path, { method = 'GET', body, headers = {}, raw } = {}) {
  return new Request(ORIGIN + path, {
    method,
    headers: { 'origin': ORIGIN, 'x-forwarded-for': '10.0.0.1', 'host': 'localhost:3000',
      ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined)
  });
}
async function call(fn, r) {
  const res = await fn(r);
  return { status: res.status, body: await res.json() };
}
const adminCall = (body, pw = process.env.ADMIN_PASSWORD, ip = '10.0.0.9') =>
  call(admin.POST, req('/api/admin', { method: 'POST', body, headers: { 'x-admin-password': pw, 'x-forwarded-for': ip } }));

/* tiny valid-looking JPEG (magic bytes are what the server checks) */
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), crypto.randomBytes(2000)]).toString('base64');

const subject = {
  first_name: 'Jane', age: 29, city: 'Austin', region: 'Texas', country: 'United States',
  usernames: { instagram: '@janedoe_88', tiktok: 'JaneDoe_88', snapchat: '', x: '' },
  email: 'Client@Example.com',
  photo: { data: jpeg, type: 'image/jpeg' },
  consent: { adult: true, terms: true }
};

let passed = 0;
async function step(name, fn) {
  const t = Date.now();
  await fn();
  passed++;
  console.log(`  ✓ ${name} (${Date.now() - t}ms)`);
}

console.log(`\nProfile Check end-to-end test${LIVE ? ' (LIVE platform probes)' : ''}\n`);

/* ── payments switch ── */
await step('payments are off by default: no prices published, checkout refused', async () => {
  assert.equal(SETTINGS.PAYMENTS_ENABLED, false);
  let r = await call(status.GET, req('/api/status'));
  assert.equal(r.body.payments_enabled, false);
  assert.deepEqual(r.body.payments, { stripe: false, paystack: false });
  r = await call(checkout.GET, req('/api/checkout'));
  assert.equal(r.body.pricing, undefined);
  r = await call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: 'PC-AAAAAAAA', token: 'x'.repeat(43), provider: 'paystack' } }));
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'payments_disabled');
  assert.equal(stripeCalls.length + paystackCalls.length, 0);
});

await step('scan rejects foreign origins', async () => {
  const r = await call(scan.POST, req('/api/scan', { method: 'POST', body: subject, headers: { origin: 'https://evil.test' } }));
  assert.equal(r.status, 403);
});

await step('scan rejects minors and missing consent', async () => {
  let r = await call(scan.POST, req('/api/scan', { method: 'POST', body: { ...subject, age: 17 } }));
  assert.equal(r.status, 400);
  assert.match(r.body.error, /adults/);
  r = await call(scan.POST, req('/api/scan', { method: 'POST', body: { ...subject, consent: { adult: true, terms: false } } }));
  assert.equal(r.status, 400);
});

await step('scan rejects non-image uploads', async () => {
  const r = await call(scan.POST, req('/api/scan', { method: 'POST', body: { ...subject, photo: { data: Buffer.from('<?php evil').toString('base64') } } }));
  assert.equal(r.status, 400);
  assert.match(r.body.error, /JPG or PNG/);
});

/* ── lead flow (payments off) ── */
const leadReq = (body, ip = '10.0.0.1') => call(lead.POST, req('/api/lead', { method: 'POST', body, headers: { 'x-forwarded-for': ip } }));
let L;
await step('lead: scan returns real counts and no pricing', async () => {
  const r = await call(scan.POST, req('/api/scan', { method: 'POST', body: subject, headers: { 'x-forwarded-for': '10.1.0.1' } }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  L = r.body;
  assert.equal(L.payments_enabled, false);
  assert.equal(L.pricing, undefined, 'no prices while payments are off');
  if (!LIVE) assert.equal(L.preview.usernames.found, 3);
  assert.equal(L.preview.image.matches, 1);
  assert.equal(L.preview.web.results, 2);
});

await step('scan notification: sent once to the default form, with counts and no photo', async () => {
  const posts = scanPosts().filter(f => f.body.case_id === L.case_id);
  assert.equal(posts.length, 1);
  const f = posts[0];
  assert.equal(f.path, '/f/xkolgbbg', 'falls back to the existing form');
  const b = f.body;
  assert.equal(b._subject, `New Profile Check scan: ${L.case_id}`);
  assert.equal(b.client_email, 'client@example.com');
  assert.equal(b.person_searched, 'Jane, age 29, Austin, Texas, United States');
  assert.equal(b.usernames_entered, 'instagram: @janedoe_88 · tiktok: @JaneDoe_88');
  assert.equal(b.photo_uploaded, 'yes');
  if (!LIVE) assert.match(b.username_check, /^Username matches: 3 on 3 platforms \(\d+ checked automatically, 5 need a manual check\)$/);
  assert.equal(b.image_search, 'Image matches: 1');
  assert.equal(b.web_search, 'Relevant web results: 2');
  assert.equal(b.admin_link, `http://localhost:3000/admin.html?case=${L.case_id}`);
  const raw = JSON.stringify(f.body);
  assert.ok(raw.length < 2000 && !raw.includes(subject.photo.data.slice(0, 40)), 'photo is never sent');
  assert.ok(!('email' in b), 'scan email has no reply-to: the client has not asked to be contacted');
  assert.equal(db.profile_check_cases.find(x => x.id === L.case_id).scan_notified, true);
});

await step('scan notification: skipped checks are labelled, FORMSPREE_SCAN_FORM_ID is used when set', async () => {
  process.env.FORMSPREE_SCAN_FORM_ID = 'scanform1';
  const saved = process.env.TINEYE_API_KEY;
  delete process.env.TINEYE_API_KEY;
  try {
    const r = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.1.1.1' }, body: { ...subject, usernames: {} } }));
    assert.equal(r.status, 200);
    const f = scanPosts().at(-1);
    assert.equal(f.body.case_id, r.body.case_id);
    assert.equal(f.path, '/f/scanform1');
    assert.equal(f.body.usernames_entered, '(none)');
    assert.equal(f.body.photo_uploaded, 'yes');
    assert.equal(f.body.username_check, 'Username matches: skipped (no usernames)');
    assert.equal(f.body.image_search, 'Image matches: skipped (not set up)');
  } finally {
    delete process.env.FORMSPREE_SCAN_FORM_ID;
    process.env.TINEYE_API_KEY = saved;
  }
  const r = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.1.1.2' }, body: { ...subject, usernames: {}, photo: null } }));
  assert.equal(scanPosts().at(-1).path, '/f/xkolgbbg');
  assert.equal(scanPosts().at(-1).body.photo_uploaded, 'no');
  assert.equal(scanPosts().at(-1).body.image_search, 'Image matches: skipped (no photo)');
  assert.equal(scanPosts().at(-1).body.case_id, r.body.case_id);
});

await step('scan notification: Formspree down → scan still works, saved with scan_notified false', async () => {
  mocks.formspreeFail = true;
  let r;
  try {
    r = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.1.1.3' }, body: { ...subject, usernames: {}, photo: null } }));
  } finally {
    mocks.formspreeFail = false;
  }
  assert.equal(r.status, 200);
  assert.ok(r.body.preview);
  const row = db.profile_check_cases.find(x => x.id === r.body.case_id);
  assert.equal(row.status, 'scanned_unpaid');
  assert.equal(row.scan_notified, false);
  const a = await adminCall({ action: 'get', id: r.body.case_id });
  assert.equal(a.body.case.scan_notified, false, 'admin sees it');
});

await step('scan notification: database without the scan_notified column → scan still works', async () => {
  mocks.missingColumns.add('scan_notified');
  let r;
  try {
    r = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.1.1.4' }, body: { ...subject, usernames: {}, photo: null } }));
  } finally {
    mocks.missingColumns.delete('scan_notified');
  }
  assert.equal(r.status, 200);
  assert.ok(db.profile_check_cases.find(x => x.id === r.body.case_id), 'case saved');
  assert.equal(scanPosts().at(-1).body.case_id, r.body.case_id, 'email still sent');
});

await step('lead: validates name, email, phone and token', async () => {
  const base = { case_id: L.case_id, token: L.token, name: 'Sam Client', email: 'sam@example.com', contact_method: 'email' };
  let r = await leadReq({ ...base, name: '' });
  assert.equal(r.status, 400);
  r = await leadReq({ ...base, email: 'nope' });
  assert.equal(r.status, 400);
  r = await leadReq({ ...base, contact_method: 'text' });
  assert.equal(r.status, 400, 'text message needs a phone number');
  assert.match(r.body.error, /phone number/);
  for (const old of ['whatsapp', 'phone', 'carrier-pigeon']) {
    r = await leadReq({ ...base, phone: '+234 803 123 4567', contact_method: old });
    assert.equal(r.status, 400, `${old} is not a contact option`);
  }
  r = await leadReq({ ...base, phone: 'call me maybe' });
  assert.equal(r.status, 400);
  r = await leadReq({ ...base, token: 'x'.repeat(43) });
  assert.equal(r.status, 404);
  r = await call(lead.POST, req('/api/lead', { method: 'POST', body: base, headers: { origin: 'https://evil.test' } }));
  assert.equal(r.status, 403);
  assert.equal(leadPosts().length, 0, 'nothing sent for invalid requests');
  assert.equal(db.profile_check_cases.find(x => x.id === L.case_id).status, 'scanned_unpaid');
});

await step('lead: saved as "lead" and sent to Formspree with everything needed to call back', async () => {
  const before = emails.length;
  const r = await leadReq({ case_id: L.case_id, token: L.token, name: 'Sam Client', email: 'Sam@Example.com',
    phone: '+234 803 123 4567', contact_method: 'text', message: 'Evenings are best.' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ok, true);
  assert.equal(scanPosts().filter(f => f.body.case_id === L.case_id).length, 1, 'lead does not re-send the scan email');

  const row = db.profile_check_cases.find(x => x.id === L.case_id);
  assert.equal(row.status, 'lead');
  assert.ok(row.lead_at);
  assert.equal(row.client_email, 'sam@example.com');
  assert.deepEqual(row.lead, { name: 'Sam Client', email: 'sam@example.com', phone: '+234 803 123 4567',
    contact_method: 'text', message: 'Evenings are best.', notified: true });

  assert.equal(leadPosts().length, 1);
  const f = leadPosts()[0];
  assert.equal(f.path, '/f/xkolgbbg');
  assert.equal(f.headers.Accept, 'application/json');
  const b = f.body;
  assert.equal(b.case_id, L.case_id);
  assert.equal(b.client_name, 'Sam Client');
  assert.equal(b.email, 'sam@example.com', 'reply-to is the client');
  assert.equal(b.client_phone, '+234 803 123 4567');
  assert.equal(b.preferred_contact, 'Text message');
  assert.match(b._subject, /\(Text message\)$/);
  assert.equal(b.message, 'Evenings are best.');
  assert.equal(b.person_searched, 'Jane, age 29, Austin, Texas, United States');
  if (!LIVE) assert.match(b.preview_counts, /^Username matches: 3 on 3 platforms · Image matches: 1 · Relevant web results: 2$/);
  assert.equal(b.admin_link, `http://localhost:3000/admin.html?case=${L.case_id}`);
  assert.match(b._subject, new RegExp(L.case_id));

  assert.equal(emails.length, before + 1, 'client gets a confirmation when Resend is set');
  assert.deepEqual(emails.at(-1).to, ['sam@example.com']);
  assert.match(emails.at(-1).text, /within 24 hours/);
});

await step('lead: a second submit is accepted but not re-sent', async () => {
  const r = await leadReq({ case_id: L.case_id, token: L.token, name: 'Sam Client', email: 'sam@example.com', contact_method: 'email' });
  assert.equal(r.status, 200);
  assert.equal(r.body.already, true);
  assert.equal(leadPosts().length, 1);
});

let Z;
await step('lead: zero-result scan, no RESEND_API_KEY, client emails skipped cleanly', async () => {
  const saved = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    let r = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.1.0.2' },
      body: { ...subject, usernames: {}, photo: null, first_name: 'Nobody' } }));
    assert.equal(r.status, 200);
    Z = r.body;
    assert.equal(Z.preview.usernames.found, 0);
    assert.equal(Z.preview.web.results, 0, 'counts stay real: nothing relevant for this name');
    const before = emails.length;
    r = await leadReq({ case_id: Z.case_id, token: Z.token, name: 'Ada', email: 'ada@example.com', contact_method: 'email' });
    assert.equal(r.status, 200);
    assert.equal(emails.length, before, 'no Resend call without a key');
    assert.equal(leadPosts().at(-1).body.client_phone, '(not given)');
    assert.equal(leadPosts().at(-1).body.preferred_contact, 'Email');
    assert.match(leadPosts().at(-1).body.preview_counts, /Username matches: not run \(skipped\) · Image matches: not run \(skipped\) · Relevant web results: 0/);
  } finally {
    process.env.RESEND_API_KEY = saved;
  }
});

await step('lead: if Formspree is down the lead is still saved and flagged', async () => {
  const s1 = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.1.0.3' }, body: { ...subject, usernames: {}, photo: null } }));
  mocks.formspreeFail = true;
  try {
    const r = await leadReq({ case_id: s1.body.case_id, token: s1.body.token, name: 'Bo', email: 'bo@example.com', contact_method: 'email' });
    assert.equal(r.status, 200);
  } finally {
    mocks.formspreeFail = false;
  }
  const row = db.profile_check_cases.find(x => x.id === s1.body.case_id);
  assert.equal(row.status, 'lead');
  assert.equal(row.lead.notified, false);
});

await step('admin: leads tab shows the lead with contact details and full scan data', async () => {
  let r = await adminCall({ action: 'login' });
  assert.equal(r.body.payments_enabled, false);
  r = await adminCall({ action: 'list' });
  assert.equal(r.status, 200);
  const c = r.body.cases.find(x => x.id === L.case_id);
  assert.ok(c, 'default list is leads');
  assert.equal(c.lead.phone, '+234 803 123 4567');
  assert.ok(r.body.cases.every(x => x.status === 'lead'));
  r = await adminCall({ action: 'get', id: L.case_id });
  assert.equal(r.body.case.lead.name, 'Sam Client');
  assert.ok(r.body.items.usernames.length >= 60, 'every platform result is visible');
  assert.ok(r.body.items.web.some(w => w.url.includes('club.test')));
  assert.equal(r.body.items.image.length, 1);
});

await step('admin: mark contacted, then closed (starts the photo clock)', async () => {
  let r = await adminCall({ action: 'set_status', id: L.case_id, status: 'contacted' });
  assert.equal(r.status, 200);
  let row = db.profile_check_cases.find(x => x.id === L.case_id);
  assert.equal(row.status, 'contacted');
  assert.ok(row.contacted_at);
  r = await adminCall({ action: 'list', filter: 'contacted' });
  assert.deepEqual(r.body.cases.map(x => x.id), [L.case_id]);

  r = await adminCall({ action: 'set_status', id: L.case_id, status: 'closed' });
  assert.equal(r.status, 200);
  row = db.profile_check_cases.find(x => x.id === L.case_id);
  assert.equal(row.status, 'closed');
  assert.ok(row.closed_at);
  const days = (new Date(row.photo_delete_after) - Date.now()) / 86400000;
  assert.ok(days > 29.9 && days <= 30);
  r = await adminCall({ action: 'list', filter: 'closed' });
  assert.ok(r.body.cases.some(x => x.id === L.case_id));

  r = await adminCall({ action: 'set_status', id: L.case_id, status: 'paid' });
  assert.equal(r.status, 400, 'only lead statuses allowed');
});

await step('admin: scans without a contact request cannot be moved or published', async () => {
  const s1 = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.1.0.4' }, body: { ...subject, usernames: {}, photo: null } }));
  let r = await adminCall({ action: 'set_status', id: s1.body.case_id, status: 'contacted' });
  assert.equal(r.status, 400);
  r = await adminCall({ action: 'publish', id: s1.body.case_id, report_text: 'x' });
  assert.equal(r.status, 400);
  r = await adminCall({ action: 'list', filter: 'scans' });
  assert.ok(r.body.cases.some(x => x.id === s1.body.case_id));
});

await step('admin: optional report can still be published for a lead', async () => {
  const r = await adminCall({ action: 'publish', id: L.case_id, report_text: 'Findings for Sam.', decisions: {} });
  assert.equal(r.status, 200);
  const row = db.profile_check_cases.find(x => x.id === L.case_id);
  assert.equal(row.status, 'closed', 'lead status kept');
  assert.ok(row.completed_at);
  const token = new URL(r.body.link).searchParams.get('token');
  const rep = await call(report.GET, req(`/api/report?case=${L.case_id}&token=${encodeURIComponent(token)}`));
  assert.equal(rep.status, 200);
  assert.equal(rep.body.report_text, 'Findings for Sam.');
});

/* ── paid flow (kept for PAYMENTS_ENABLED = true) ── */
SETTINGS.PAYMENTS_ENABLED = true;
await step('payments on: pricing comes from the single config value', async () => {
  const r = await call(checkout.GET, req('/api/checkout'));
  assert.equal(r.body.pricing.usd.display, '$14.99');
  assert.equal(r.body.pricing.usd.amount, SETTINGS.priceUsdCents);
});

/* ── Stripe flow ── */
let A;
await step('scan runs and returns counts only', async () => {
  const r = await call(scan.POST, req('/api/scan', { method: 'POST', body: subject }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  A = r.body;
  assert.match(A.case_id, /^PC-[A-Z0-9]{8}$/);
  const p = A.preview;
  if (!LIVE) {
    /* 3 fake hits (GitHub, Chess.com, Tinder) for one de-duplicated username */
    assert.equal(p.usernames.found, 3);
    assert.equal(p.usernames.platforms_with_hits, 3);
    assert.equal(p.usernames.platforms_manual, 5);
  }
  assert.equal(p.image.matches, 1);
  assert.equal(p.web.results, 2, 'only results that mention the details count');
  const leaked = JSON.stringify(r.body);
  for (const word of ['http', 'github', 'GitHub', 'example-dating', 'club.test']) {
    assert.ok(!leaked.includes(word), `preview leaked "${word}"`);
  }
});

await step('case saved as scanned_unpaid with hashed token and private photo', async () => {
  const row = db.profile_check_cases.find(r => r.id === A.case_id);
  assert.equal(row.status, 'scanned_unpaid');
  assert.equal(row.client_email, 'client@example.com');
  assert.notEqual(row.client_token_hash, A.token);
  assert.deepEqual(row.subject.usernames, ['janedoe_88'], 'usernames de-duplicated case-insensitively');
  assert.ok(bucket.has(`${SETTINGS.photoBucket}/${A.case_id}/subject.jpg`));
  assert.equal(row.photo_path, `${A.case_id}/subject.jpg`);
});

await step('status requires the right token', async () => {
  let r = await call(status.GET, req(`/api/status?case=${A.case_id}&token=${A.token}`));
  assert.equal(r.body.status, 'scanned_unpaid');
  r = await call(status.GET, req(`/api/status?case=${A.case_id}&token=${'x'.repeat(43)}`));
  assert.equal(r.status, 404);
});

await step('report is locked before payment', async () => {
  const r = await call(report.GET, req(`/api/report?case=${A.case_id}&token=${A.token}`));
  assert.equal(r.status, 404);
});

await step('stripe checkout session created with the configured price', async () => {
  const r = await call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: A.case_id, token: A.token, provider: 'stripe' } }));
  assert.equal(r.status, 200);
  assert.match(r.body.url, /\/__mock\/pay\?session=cs_test_/);
  const sent = stripeCalls.at(-1);
  assert.equal(sent['line_items[0][price_data][unit_amount]'], '1499');
  assert.equal(sent['line_items[0][price_data][currency]'], 'usd');
  assert.equal(sent['metadata[case_id]'], A.case_id);
  assert.equal(sent.success_url, `${ORIGIN}/profile-check.html?case=${A.case_id}&paid=1`);
});

await step('stripe webhook rejects a bad signature', async () => {
  const { raw } = stripeWebhook(A.case_id);
  const r = await call(webhook.POST, req('/api/webhook', { method: 'POST', raw, headers: { 'stripe-signature': `t=${Math.floor(Date.now() / 1000)},v1=deadbeef` } }));
  assert.equal(r.status, 400);
  assert.equal(db.profile_check_cases.find(x => x.id === A.case_id).status, 'scanned_unpaid');
});

await step('stripe webhook marks the case paid and emails the client once', async () => {
  const before = emails.length;
  const ev = stripeWebhook(A.case_id);
  let r = await call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: ev.headers }));
  assert.equal(r.status, 200);
  const row = db.profile_check_cases.find(x => x.id === A.case_id);
  assert.equal(row.status, 'paid');
  assert.equal(row.amount, 1499);
  assert.equal(emails.length, before + 1);
  assert.deepEqual(emails.at(-1).to, ['client@example.com']);
  assert.ok(emails.at(-1).html.includes(A.case_id));

  /* Stripe retries webhooks — the second delivery must not re-send */
  r = await call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: ev.headers }));
  assert.equal(r.status, 200);
  assert.equal(emails.length, before + 1);
});

await step('checkout after payment says already paid', async () => {
  const r = await call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: A.case_id, token: A.token, provider: 'stripe' } }));
  assert.equal(r.body.already_paid, true);
});

/* ── admin ── */
await step('admin rejects a wrong password', async () => {
  const r = await adminCall({ action: 'list' }, 'nope');
  assert.equal(r.status, 401);
});

let items;
await step('admin lists paid cases and opens raw scan data', async () => {
  let r = await adminCall({ action: 'list', filter: 'paid' });
  assert.equal(r.status, 200);
  assert.ok(r.body.cases.some(c => c.id === A.case_id));
  r = await adminCall({ action: 'get', id: A.case_id });
  assert.equal(r.status, 200);
  assert.ok(r.body.photo_url.includes('/storage/v1/object/sign/'));
  assert.ok(!('client_token_hash' in r.body.case), 'token hashes are never sent to the browser');
  items = r.body.items;
  assert.ok(items.usernames.length >= 60);
  assert.ok(items.usernames.some(u => u.state === 'manual' && u.platform === 'Instagram'));
});

await step('admin saves decisions and publishes; client is emailed a private link', async () => {
  const found = items.usernames.filter(u => u.state === 'found');
  const instagram = items.usernames.find(u => u.platform === 'Instagram');
  const decisions = {
    [found[0]?.key || 'none']: 'confirmed',
    [found[1]?.key || 'none2']: 'not_confirmed',
    [instagram.key]: 'confirmed',            /* manual check the investigator verified by hand */
    [items.web.find(w => w.url.includes('club.test')).key]: 'exclude',
    'bogus': 'hacked'                        /* invalid values are dropped */
  };
  let r = await adminCall({ action: 'publish', id: A.case_id, report_text: '', decisions });
  assert.equal(r.status, 400, 'cannot publish an empty report');

  r = await adminCall({ action: 'save', id: A.case_id, report_text: 'Draft', decisions });
  assert.equal(r.status, 200);
  assert.ok(!('bogus' in db.profile_check_cases.find(x => x.id === A.case_id).review.decisions));

  const before = emails.length;
  r = await adminCall({ action: 'publish', id: A.case_id, report_text: 'Final report.\n<script>alert(1)</script>', decisions });
  assert.equal(r.status, 200);
  assert.ok(r.body.emailed);
  assert.match(r.body.link, /^http:\/\/localhost:3000\/report\.html\?case=PC-[A-Z0-9]{8}&token=/);
  assert.equal(emails.length, before + 1);
  assert.ok(emails.at(-1).html.includes(r.body.link.replace(/&/g, '&amp;')));
  const row = db.profile_check_cases.find(x => x.id === A.case_id);
  assert.equal(row.status, 'complete');
  const days = (new Date(row.photo_delete_after) - Date.now()) / 86400000;
  assert.ok(days > 29.9 && days <= 30, 'photo scheduled for deletion 30 days after completion');
  A.reportLink = r.body.link;
});

await step('report shows findings, confirmed first, excluded items removed', async () => {
  const token = new URL(A.reportLink).searchParams.get('token');
  const r = await call(report.GET, req(`/api/report?case=${A.case_id}&token=${encodeURIComponent(token)}`));
  assert.equal(r.status, 200);
  const f = r.body.findings;
  assert.equal(f.usernames[0].decision, 'confirmed');
  assert.ok(f.usernames.some(u => u.platform === 'Instagram' && u.decision === 'confirmed'));
  assert.ok(!f.web.some(w => w.url.includes('club.test')), 'excluded web result hidden');
  assert.ok(f.web.some(w => w.url.includes('forum.test')));
  assert.equal(f.image.length, 1);
  assert.ok(r.body.report_text.includes('<script>'), 'stored as text; the page renders it with textContent');
  assert.ok(!JSON.stringify(r.body).includes('client@example.com'), 'report does not expose the client email');
});

await step('client scan token cannot open the report', async () => {
  const r = await call(report.GET, req(`/api/report?case=${A.case_id}&token=${A.token}`));
  assert.equal(r.status, 404);
});

/* ── Paystack flow ── */
let B;
await step('paystack: scan without photo or usernames skips those steps cleanly', async () => {
  const r = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.2' },
    body: { ...subject, usernames: {}, photo: null, email: 'ng@example.com' } }));
  assert.equal(r.status, 200);
  B = r.body;
  assert.equal(B.preview.usernames.status, 'skipped');
  assert.equal(B.preview.usernames.found, 0);
  assert.equal(B.preview.image.status, 'skipped');
  assert.equal(B.preview.image.reason, 'no_photo');
});

await step('paystack checkout uses NGN and the configured kobo amount', async () => {
  const r = await call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: B.case_id, token: B.token, provider: 'paystack' } }));
  assert.equal(r.status, 200);
  const sent = paystackCalls.at(-1);
  assert.equal(sent.currency, 'NGN');
  assert.equal(sent.amount, SETTINGS.priceNgnKobo);
  assert.equal(sent.metadata.case_id, B.case_id);
  B.reference = sent.reference;
});

await step('paystack webhook ignores a wrong amount', async () => {
  const ev = paystackWebhook(B.case_id, B.reference, 100);
  const r = await call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: ev.headers }));
  assert.equal(r.status, 200);
  assert.equal(db.profile_check_cases.find(x => x.id === B.case_id).status, 'scanned_unpaid');
});

await step('paystack webhook rejects a bad signature, accepts a good one', async () => {
  const ev = paystackWebhook(B.case_id, B.reference, SETTINGS.priceNgnKobo);
  let r = await call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: { 'x-paystack-signature': 'f'.repeat(128) } }));
  assert.equal(r.status, 400);
  r = await call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: ev.headers }));
  assert.equal(r.status, 200);
  const row = db.profile_check_cases.find(x => x.id === B.case_id);
  assert.equal(row.status, 'paid');
  assert.equal(row.currency, 'ngn');
  assert.deepEqual(emails.at(-1).to, ['ng@example.com']);
});

/* ── optional keys missing ── */
await step('without STRIPE_SECRET_KEY: status hides Stripe, checkout refuses it clearly, Paystack still works', async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    let r = await call(status.GET, req('/api/status'));
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.payments, { stripe: false, paystack: true });

    const s = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.4' }, body: { ...subject, usernames: {}, photo: null } }));
    assert.equal(s.status, 200);
    const stripeBefore = stripeCalls.length;
    r = await call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: s.body.case_id, token: s.body.token, provider: 'stripe' } }));
    assert.equal(r.status, 503);
    assert.equal(r.body.code, 'provider_unavailable');
    assert.match(r.body.error, /Paystack/);
    assert.equal(stripeCalls.length, stripeBefore, 'Stripe API never called');

    r = await call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: s.body.case_id, token: s.body.token, provider: 'paystack' } }));
    assert.equal(r.status, 200);
    assert.ok(r.body.url);

    r = await call(status.GET, req(`/api/status?case=${s.body.case_id}&token=${s.body.token}`));
    assert.equal(r.body.status, 'scanned_unpaid');
    assert.equal(r.body.payments.stripe, false);
  } finally {
    process.env.STRIPE_SECRET_KEY = saved;
  }
  const r = await call(status.GET, req('/api/status'));
  assert.deepEqual(r.body.payments, { stripe: true, paystack: true });
});
SETTINGS.PAYMENTS_ENABLED = false;

await step('missing TinEye / Brave keys skip those steps cleanly', async () => {
  const saved = [process.env.TINEYE_API_KEY, process.env.BRAVE_SEARCH_API_KEY];
  delete process.env.TINEYE_API_KEY;
  delete process.env.BRAVE_SEARCH_API_KEY;
  const r = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.3' }, body: { ...subject, usernames: {} } }));
  [process.env.TINEYE_API_KEY, process.env.BRAVE_SEARCH_API_KEY] = saved;
  assert.equal(r.status, 200);
  assert.equal(r.body.preview.image.status, 'skipped');
  assert.equal(r.body.preview.image.reason, 'not_configured');
  assert.equal(r.body.preview.web.status, 'skipped');
  assert.equal(r.body.preview.web.results, 0);
});

/* ── saving failures are never hidden ── */
const SAVE_FAILED = 'We could not save this scan, please try again or email admin@cheattrace.com';
await step('scan: insert failure → clear error, no case ID, real error logged', async () => {
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  mocks.failInserts = true;
  let r;
  try {
    r = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.2.0.1' }, body: { ...subject, usernames: {}, photo: null } }));
  } finally {
    mocks.failInserts = false;
    console.error = orig;
  }
  assert.equal(r.status, 502);
  assert.equal(r.body.error, SAVE_FAILED);
  assert.ok(!('case_id' in r.body), 'no case ID for an unsaved scan');
  assert.ok(logged.some(l => l.includes('NOT SAVED') && l.includes('mock insert failure')), 'real Supabase error is logged');
});

await step('scan: Supabase not configured → clear error before scanning', async () => {
  const saved = process.env.SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  const orig = console.error; console.error = () => {};
  let r;
  try {
    r = await call(scan.POST, req('/api/scan', { method: 'POST', headers: { 'x-forwarded-for': '10.2.0.2' }, body: subject }));
  } finally {
    process.env.SUPABASE_URL = saved;
    console.error = orig;
  }
  assert.equal(r.status, 503);
  assert.equal(r.body.error, SAVE_FAILED);
  assert.ok(!('case_id' in r.body));
});

/* ── health check ── */
const healthCall = (body = {}, pw = process.env.ADMIN_PASSWORD, ip = '10.3.0.1') =>
  call(health.POST, req('/api/health', { method: 'POST', body, headers: { 'x-admin-password': pw, 'x-forwarded-for': ip } }));

await step('health: requires the admin password', async () => {
  let r = await healthCall({}, 'wrong', '10.3.0.9');
  assert.equal(r.status, 401);
  r = await call(health.POST, req('/api/health', { method: 'POST', body: {}, headers: { 'x-forwarded-for': '10.3.0.9' } }));
  assert.equal(r.status, 401);
});

await step('health: all green, case lookup, test row cleaned up, no secrets in the output', async () => {
  const before = db.profile_check_cases.length;
  const r = await healthCall({ case_id: L.case_id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const h = r.body;
  assert.deepEqual(h.env, { SUPABASE_URL: true, SUPABASE_SERVICE_ROLE_KEY: true, ADMIN_PASSWORD: true, FORMSPREE_SCAN_FORM_ID: false });
  assert.equal(h.supabase.host, 'mock-project.supabase.test');
  assert.equal(h.supabase.key_type, 'service_role');
  assert.equal(h.supabase.read_cases.ok, true);
  assert.equal(h.supabase.columns.ok, true);
  assert.equal(h.supabase.write_test.insert.ok, true);
  assert.equal(h.supabase.write_test.update_scan_notified.ok, true);
  assert.equal(h.supabase.write_test.delete.ok, true);
  assert.equal(h.supabase.photo_bucket.private, true);
  assert.equal(h.supabase.cases_total, before);
  assert.equal(db.profile_check_cases.length, before, 'test row deleted');
  assert.equal(h.supabase.case_lookup.found, true);
  assert.equal(h.supabase.case_lookup.status, 'closed');
  assert.equal(h.formspree.ok, true);
  assert.equal(h.formspree.http_status, 200);
  assert.equal(h.formspree.form_id, 'xkolgbbg');
  assert.match(h.formspree.form_id_source, /not set/);
  assert.equal(formspree.at(-1).body.source, 'Health check');
  assert.equal(h.ok, true);
  const raw = JSON.stringify(h);
  for (const secret of [process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.ADMIN_PASSWORD]) {
    assert.ok(!raw.includes(secret), 'secret leaked');
  }
});

await step('health: reports missing columns, unknown case, anon key and Formspree errors', async () => {
  mocks.missingColumns.add('scan_notified');
  mocks.formspreeFail = true;
  const savedKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  let r;
  try {
    r = await healthCall({ case_id: 'PC-DFASPXNS' });
  } finally {
    mocks.missingColumns.delete('scan_notified');
    mocks.formspreeFail = false;
  }
  const h = r.body;
  assert.equal(h.ok, false);
  assert.deepEqual(h.supabase.columns.missing, ['scan_notified']);
  assert.match(h.supabase.columns.fix, /profile-check\.sql/);
  assert.equal(h.supabase.write_test.update_scan_notified.ok, false);
  assert.equal(h.supabase.case_lookup.found, false);
  assert.equal(h.formspree.ok, false);
  assert.equal(h.formspree.http_status, 500);
  assert.equal(h.formspree.error, 'down');
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from('{"role":"anon"}').toString('base64url') + '.x';
  try {
    r = await healthCall({ formspree: false }, process.env.ADMIN_PASSWORD, '10.3.0.2');
  } finally {
    process.env.SUPABASE_SERVICE_ROLE_KEY = savedKey;
  }
  assert.equal(r.body.supabase.key_type, 'anon');
  assert.equal(r.body.supabase.key_ok, false);
  assert.match(r.body.supabase.key_note, /service_role/);
  assert.equal(r.body.formspree.skipped, 'not requested');
});

await step('health: still answers when Supabase is not configured', async () => {
  const saved = process.env.SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  let r;
  try {
    r = await healthCall({ formspree: false });
  } finally {
    process.env.SUPABASE_URL = saved;
  }
  assert.equal(r.status, 200);
  assert.equal(r.body.env.SUPABASE_URL, false);
  assert.match(r.body.supabase.skipped, /SUPABASE_URL/);
  assert.equal(r.body.ok, false);
});

await step('admin list still shows cases on a database without the new columns', async () => {
  mocks.missingColumns.add('scan_notified').add('lead').add('lead_at');
  let r;
  try {
    r = await adminCall({ action: 'list', filter: 'all' });
  } finally {
    ['scan_notified', 'lead', 'lead_at'].forEach(c => mocks.missingColumns.delete(c));
  }
  assert.equal(r.status, 200);
  assert.ok(r.body.cases.length > 0);
  assert.match(r.body.warning, /profile-check\.sql/);
});

/* ── rate limit ── */
await step('rate limit: 5 scans per IP per hour, then 429', async () => {
  const body = { ...subject, usernames: {}, photo: null };
  for (let i = 0; i < 5; i++) {
    const r = await call(scan.POST, req('/api/scan', { method: 'POST', body, headers: { 'x-forwarded-for': '10.9.9.9' } }));
    assert.equal(r.status, 200, `scan ${i + 1}`);
  }
  const r = await call(scan.POST, req('/api/scan', { method: 'POST', body, headers: { 'x-forwarded-for': '10.9.9.9' } }));
  assert.equal(r.status, 429);
  assert.ok(db.profile_check_rate_limits.every(x => !x.ip_hash.includes('10.9.9.9')), 'IPs stored hashed');
});

await step('admin brute force is locked out after 10 failures', async () => {
  for (let i = 0; i < 10; i++) await adminCall({ action: 'login' }, 'wrong', '10.6.6.6');
  const r = await adminCall({ action: 'login' }, process.env.ADMIN_PASSWORD, '10.6.6.6');
  assert.equal(r.status, 429);
});

/* ── cleanup cron ── */
await step('cron requires CRON_SECRET', async () => {
  const r = await call(cron.GET, req('/api/cron-cleanup'));
  assert.equal(r.status, 401);
});

await step('cron deletes due photos and stale unpaid scans', async () => {
  const a = db.profile_check_cases.find(x => x.id === A.case_id);
  a.photo_delete_after = new Date(Date.now() - 1000).toISOString();
  const stale = db.profile_check_cases.find(x => x.status === 'scanned_unpaid');
  stale.created_at = new Date(Date.now() - 31 * 86400000).toISOString();
  const oldLead = db.profile_check_cases.find(x => x.id === Z.case_id);
  oldLead.created_at = new Date(Date.now() - 31 * 86400000).toISOString();

  const r = await call(cron.GET, req('/api/cron-cleanup', { headers: { authorization: 'Bearer cron-test-secret' } }));
  assert.equal(r.status, 200);
  assert.equal(r.body.photos_deleted, 1);
  assert.equal(r.body.unpaid_cases_deleted, 1);
  assert.equal(a.photo_path, null);
  assert.ok(a.photo_deleted_at);
  assert.ok(!bucket.has(`${SETTINGS.photoBucket}/${A.case_id}/subject.jpg`));
  assert.ok(!db.profile_check_cases.includes(stale));
  assert.equal(db.profile_check_cases.find(x => x.id === A.case_id).status, 'complete', 'completed case kept');
  assert.ok(db.profile_check_cases.includes(oldLead), 'leads are never auto-deleted');
  assert.ok(bucket.has(`${SETTINGS.photoBucket}/${L.case_id}/subject.jpg`), 'closed lead photo kept until its 30 days are up');
});

console.log(`\nAll ${passed} checks passed.\n`);
