/* End-to-end test of the Profile Check request flow, run against the real /api handlers.

   External services (Supabase, Formspree, Brave, Resend, Stripe, Paystack) are replaced
   by in-memory fakes (scripts/mock-services.mjs) that follow their real APIs, so this
   needs no keys, costs nothing and makes no network calls.

   Usage:  npm test
*/

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { MOCK_ENV, installMocks, stripeWebhook, paystackWebhook } from './mock-services.mjs';

const ORIGIN = 'http://localhost:3000';

Object.assign(process.env, MOCK_ENV);
const mocks = installMocks();
const { db, bucket, emails, stripeCalls, paystackCalls, formspree, braveCalls } = mocks;

/* ═════════ handlers ═════════ */

const request = await import('../api/request.js');
const checkout = await import('../api/checkout.js');
const webhook = await import('../api/webhook.js');
const status = await import('../api/status.js');
const report = await import('../api/report.js');
const admin = await import('../api/admin.js');
const cron = await import('../api/cron-cleanup.js');
const health = await import('../api/health.js');
const chat = await import('../api/chat.js');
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
const send = (body, ip = '10.0.0.1', headers = {}) =>
  call(request.POST, req('/api/request', { method: 'POST', body, headers: { 'x-forwarded-for': ip, ...headers } }));
const quietly = async fn => {
  const orig = console.error; const logged = [];
  console.error = (...a) => logged.push(a.join(' '));
  try { return { result: await fn(), logged }; } finally { console.error = orig; }
};

/* a complete, valid request */
const valid = {
  first_name: 'Jane', age: 29, city: 'Austin', region: 'Texas', country: 'United States',
  name: 'Sam Client', email: 'Sam@Example.com', phone: '+1 555 123 4567',
  contact_method: 'text', message: 'Evenings are best.',
  consent: { adult: true, terms: true }
};

const SAVE_FAILED = 'We could not save your request, please try again or email admin@cheattrace.com';

/* legacy rows (old instant scan) and paid-flow rows are seeded directly */
async function seedCase(id, extra = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.profile_check_cases.push({
    id, status: 'scanned_unpaid', created_at: new Date().toISOString(),
    client_email: 'paid@example.com',
    client_token_hash: crypto.createHash('sha256').update(token).digest('hex'),
    subject: { first_name: 'Alex', age: 33, city: 'Lagos', region: '', country: 'Nigeria' },
    scan: { web: { status: 'skipped', reason: 'not_configured', results: [] } },
    preview: { web: { status: 'skipped', results: 0, stored: 0 } },
    review: {}, report_text: null, report_token_hash: null, photo_path: null,
    photo_delete_after: null, photo_deleted_at: null, paid_at: null, completed_at: null,
    consent: { adult: true, terms: true }, ...extra
  });
  return token;
}

let passed = 0;
async function step(name, fn) {
  const t = Date.now();
  await fn();
  passed++;
  console.log(`  ✓ ${name} (${Date.now() - t}ms)`);
}

console.log('\nProfile Check request flow test\n');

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
});

/* ── validation ── */
await step('request rejects foreign origins', async () => {
  const r = await send(valid, '10.0.0.1', { origin: 'https://evil.test' });
  assert.equal(r.status, 403);
});

await step('request validates the person, the client and consent', async () => {
  const bad = [
    [{ age: 17 }, /adults/],
    [{ first_name: '' }, /first name/],
    [{ city: '' }, /city/],
    [{ country: '' }, /country/],
    [{ name: '' }, /your name/],
    [{ email: 'nope' }, /email/],
    [{ phone: 'call me maybe' }, /phone number/],
    [{ phone: '', contact_method: 'text' }, /phone number so we can text/],
    [{ contact_method: 'whatsapp' }, /email or text message/],
    [{ contact_method: 'phone' }, /email or text message/],
    [{ consent: { adult: true, terms: false } }, /18 or older/]
  ];
  for (const [patch, msg] of bad) {
    const r = await send({ ...valid, ...patch }, '10.0.1.1');
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.match(r.body.error, msg);
  }
  assert.equal(db.profile_check_cases.length, 0, 'nothing saved');
  assert.equal(formspree.length, 0, 'nothing sent');
});

await step('old fields (usernames, photo) are ignored, never stored', async () => {
  const r = await send({ ...valid, usernames: { instagram: 'jane_88' }, photo: { data: 'AAAA', type: 'image/jpeg' } }, '10.0.1.2');
  assert.equal(r.status, 200);
  const row = db.profile_check_cases.find(x => x.id === r.body.case_id);
  assert.ok(!('usernames' in row.subject));
  assert.equal(row.photo_path ?? null, null);
  assert.equal(bucket.size, 0, 'no uploads');
  db.profile_check_cases.length = 0; formspree.length = 0; emails.length = 0; braveCalls.length = 0;
});

await step('email typos (spaces, ; , quotes) are cleaned; Formspree reply-to only when valid', async () => {
  const r = await send({ ...valid, email: ' "Sam@Example.com"; ' }, '10.0.1.3');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const row = db.profile_check_cases.find(x => x.id === r.body.case_id);
  assert.equal(row.client_email, 'sam@example.com');
  assert.equal(formspree.at(-1).body.email, 'sam@example.com', 'cleaned email is the reply-to');

  const { leadFields } = await import('../api/_lib/notify.js');
  const f = leadFields({ id: 'PC-TEST0001', subject: {}, scan: {} }, { name: 'X', email: 'not-an-email', contact_method: 'email' });
  assert.ok(!('email' in f.body), 'no reply-to field for an invalid email, so Formspree still sends');
  assert.equal(f.body.client_email, 'not-an-email', 'what was typed is still in the email');

  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /if \(window\.CT_isEmail\(email\)\) fd\.append\('email', email\);\s*else fd\.append\('email_as_typed'/, 'VERA lead: reply-to only when valid');
  db.profile_check_cases.length = 0; formspree.length = 0; emails.length = 0; braveCalls.length = 0;
});

/* ── the request ── */
let R;
await step('request is saved as a lead with everything, web search included', async () => {
  const r = await send(valid);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body).sort(), ['case_id', 'ok'], 'the visitor gets no results, only a reference');
  assert.match(r.body.case_id, /^PC-[A-Z0-9]{8}$/);
  R = r.body;

  const row = db.profile_check_cases.find(x => x.id === R.case_id);
  assert.equal(row.status, 'lead');
  assert.ok(row.lead_at);
  assert.equal(row.client_email, 'sam@example.com');
  assert.deepEqual(row.subject, { first_name: 'Jane', age: 29, city: 'Austin', region: 'Texas', country: 'United States' });
  assert.deepEqual(row.lead, { name: 'Sam Client', email: 'sam@example.com', phone: '+1 555 123 4567',
    contact_method: 'text', message: 'Evenings are best.', notified: true });
  assert.deepEqual(braveCalls, ['Jane Austin 29'], 'one web search query, name + city + age');
  assert.equal(row.scan.web.status, 'ok');
  assert.equal(row.scan.web.results.length, 3);
  assert.deepEqual(row.preview.web, { status: 'ok', reason: null, results: 1, stored: 3 });
});

await step('ONE Formspree email to xyewqbnp with everything needed to call back', async () => {
  assert.equal(formspree.length, 1);
  const f = formspree[0];
  assert.equal(f.path, '/f/xyewqbnp');
  assert.equal(f.headers.Accept, 'application/json');
  const b = f.body;
  assert.equal(b._subject, `New Profile Check request ${R.case_id} (Text message)`);
  assert.equal(b.source, 'Profile Check request');
  assert.equal(b.case_id, R.case_id);
  assert.equal(b.client_name, 'Sam Client');
  assert.equal(b.email, 'sam@example.com', 'reply-to is the client');
  assert.equal(b.client_phone, '+1 555 123 4567');
  assert.equal(b.preferred_contact, 'Text message');
  assert.equal(b.message, 'Evenings are best.');
  assert.equal(b.person_searched, 'Jane, age 29, Austin, Texas, United States');
  assert.equal(b.web_search, 'Relevant web results: 1 (3 stored for review)');
  assert.equal(b.admin_link, `http://localhost:3000/admin.html?case=${R.case_id}`);
  const raw = JSON.stringify(b).toLowerCase();
  for (const word of ['username', 'photo', 'image']) assert.ok(!raw.includes(word), `email mentions ${word}`);
});

await step('client gets a confirmation email when Resend is set', async () => {
  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].to, ['sam@example.com']);
  assert.match(emails[0].text, /within 24 hours/);
});

await step('without BRAVE_SEARCH_API_KEY or RESEND_API_KEY: no search, no client email, still saved and sent', async () => {
  const saved = [process.env.BRAVE_SEARCH_API_KEY, process.env.RESEND_API_KEY];
  delete process.env.BRAVE_SEARCH_API_KEY;
  delete process.env.RESEND_API_KEY;
  const before = { brave: braveCalls.length, emails: emails.length };
  let r;
  try {
    const orig = console.warn; console.warn = () => {};
    r = await send({ ...valid, phone: '', contact_method: 'email', message: '' }, '10.0.0.2');
    console.warn = orig;
  } finally {
    [process.env.BRAVE_SEARCH_API_KEY, process.env.RESEND_API_KEY] = saved;
  }
  assert.equal(r.status, 200);
  assert.equal(braveCalls.length, before.brave, 'Brave not called');
  assert.equal(emails.length, before.emails, 'Resend not called');
  const row = db.profile_check_cases.find(x => x.id === r.body.case_id);
  assert.equal(row.scan.web.status, 'skipped');
  const b = formspree.at(-1).body;
  assert.equal(b.case_id, r.body.case_id);
  assert.equal(b.web_search, 'Web search: not run (not set up)');
  assert.equal(b.client_phone, '(not given)');
  assert.equal(b.preferred_contact, 'Email');
  assert.equal(b.message, '(none)');
});

await step('FORMSPREE_FORM_ID env var overrides the default form; blank falls back to xyewqbnp', async () => {
  process.env.FORMSPREE_FORM_ID = 'otherform';
  try {
    await send(valid, '10.0.0.3');
  } finally {
    delete process.env.FORMSPREE_FORM_ID;
  }
  assert.equal(formspree.at(-1).path, '/f/otherform');
  process.env.FORMSPREE_FORM_ID = '  ';
  try {
    await send(valid, '10.0.0.7');
  } finally {
    delete process.env.FORMSPREE_FORM_ID;
  }
  assert.equal(formspree.at(-1).path, '/f/xyewqbnp');
});

await step('Formspree down: request still saved, flagged not notified, visitor still thanked', async () => {
  mocks.formspreeFail = true;
  let out;
  try {
    out = await quietly(() => send(valid, '10.0.0.4'));
  } finally {
    mocks.formspreeFail = false;
  }
  const r = out.result;
  assert.equal(r.status, 200);
  const row = db.profile_check_cases.find(x => x.id === r.body.case_id);
  assert.equal(row.status, 'lead');
  assert.equal(row.lead.notified, false);
  assert.ok(out.logged.some(l => l.includes('Formspree') && l.includes('HTTP 500')));
});

await step('save failure: clear error, no reference, real error logged, nothing emailed', async () => {
  const sentBefore = formspree.length;
  mocks.failInserts = true;
  let out;
  try {
    out = await quietly(() => send(valid, '10.0.0.5'));
  } finally {
    mocks.failInserts = false;
  }
  assert.equal(out.result.status, 502);
  assert.equal(out.result.body.error, SAVE_FAILED);
  assert.ok(!('case_id' in out.result.body));
  assert.ok(out.logged.some(l => l.includes('NOT SAVED') && l.includes('mock insert failure')));
  assert.equal(formspree.length, sentBefore, 'no email for an unsaved request');
});

await step('Supabase not configured: clear error', async () => {
  const saved = process.env.SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  let out;
  try {
    out = await quietly(() => send(valid, '10.0.0.6'));
  } finally {
    process.env.SUPABASE_URL = saved;
  }
  assert.equal(out.result.status, 503);
  assert.equal(out.result.body.error, SAVE_FAILED);
});

/* ── admin ── */
await step('admin rejects a wrong password', async () => {
  const r = await adminCall({ action: 'list' }, 'nope', '10.0.0.8');
  assert.equal(r.status, 401);
});

await step('admin: leads tab lists the request with contact details and web results', async () => {
  let r = await adminCall({ action: 'login' });
  assert.equal(r.body.payments_enabled, false);
  r = await adminCall({ action: 'list' });
  assert.equal(r.status, 200);
  assert.ok(r.body.cases.every(x => x.status === 'lead'));
  const c = r.body.cases.find(x => x.id === R.case_id);
  assert.equal(c.lead.phone, '+1 555 123 4567');
  assert.equal(c.preview.web.results, 1);
  r = await adminCall({ action: 'list', filter: 'scans' });
  assert.ok(r.body.cases.every(x => x.status === 'lead'), 'the old scans tab is gone (falls back to leads)');
  r = await adminCall({ action: 'get', id: R.case_id });
  assert.equal(r.body.case.lead.name, 'Sam Client');
  assert.equal(r.body.items.web.length, 3);
  assert.ok(!('photo_url' in r.body));
  assert.deepEqual(Object.keys(r.body.items), ['web']);
  assert.ok(!('client_token_hash' in r.body.case), 'token hashes are never sent to the browser');
});

await step('admin: mark contacted, then closed', async () => {
  let r = await adminCall({ action: 'set_status', id: R.case_id, status: 'contacted' });
  assert.equal(r.status, 200);
  let row = db.profile_check_cases.find(x => x.id === R.case_id);
  assert.equal(row.status, 'contacted');
  assert.ok(row.contacted_at);
  r = await adminCall({ action: 'list', filter: 'contacted' });
  assert.deepEqual(r.body.cases.map(x => x.id), [R.case_id]);
  await adminCall({ action: 'set_status', id: R.case_id, status: 'closed' });
  row = db.profile_check_cases.find(x => x.id === R.case_id);
  assert.equal(row.status, 'closed');
  assert.ok(row.closed_at);
  r = await adminCall({ action: 'list', filter: 'closed' });
  assert.ok(r.body.cases.some(x => x.id === R.case_id));
  r = await adminCall({ action: 'set_status', id: R.case_id, status: 'paid' });
  assert.equal(r.status, 400, 'only lead statuses allowed');
});

await step('admin: optional report can be published; report shows reviewed web findings only', async () => {
  const items = (await adminCall({ action: 'get', id: R.case_id })).body.items.web;
  const club = items.find(w => w.url.includes('club.test'));
  const books = items.find(w => w.url.includes('books.test'));
  const events = items.find(w => w.url.includes('events.test'));
  let r = await adminCall({ action: 'publish', id: R.case_id, report_text: '', decisions: {} });
  assert.equal(r.status, 400, 'cannot publish an empty report');
  r = await adminCall({ action: 'publish', id: R.case_id, report_text: 'Findings for Sam.\n<script>alert(1)</script>',
    decisions: { [books.key]: 'confirmed', [club.key]: 'exclude', [events.key]: 'not_confirmed', bogus: 'hacked' } });
  assert.equal(r.status, 200);
  const row = db.profile_check_cases.find(x => x.id === R.case_id);
  assert.equal(row.status, 'closed', 'lead status kept');
  assert.ok(row.completed_at);
  assert.ok(!('bogus' in row.review.decisions));
  const token = new URL(r.body.link).searchParams.get('token');
  const rep = await call(report.GET, req(`/api/report?case=${R.case_id}&token=${encodeURIComponent(token)}`));
  assert.equal(rep.status, 200);
  assert.deepEqual(Object.keys(rep.body.findings), ['web']);
  assert.deepEqual(rep.body.findings.web.map(w => w.decision), ['confirmed'], 'confirmed kept, excluded and irrelevant dropped');
  assert.ok(!('usernames' in rep.body.subject));
  assert.ok(rep.body.report_text.includes('<script>'), 'stored as text; the page renders it with textContent');
  assert.ok(!JSON.stringify(rep.body).includes('sam@example.com'), 'report does not expose the client email');
});

await step('admin: legacy scan rows (no contact request) cannot be moved or published', async () => {
  await seedCase('PC-LEGACY22');
  let r = await adminCall({ action: 'set_status', id: 'PC-LEGACY22', status: 'contacted' });
  assert.equal(r.status, 400);
  r = await adminCall({ action: 'publish', id: 'PC-LEGACY22', report_text: 'x' });
  assert.equal(r.status, 400);
});

/* ── paid flow (code kept for PAYMENTS_ENABLED = true) ── */
SETTINGS.PAYMENTS_ENABLED = true;
let P;
await step('payments on: pricing comes from the single config value', async () => {
  const r = await call(checkout.GET, req('/api/checkout'));
  assert.equal(r.body.pricing.usd.display, '$14.99');
  assert.equal(r.body.pricing.usd.amount, SETTINGS.priceUsdCents);
  P = { id: 'PC-STRPAAA2', token: await seedCase('PC-STRPAAA2') };
});

await step('stripe checkout session created with the configured price', async () => {
  const r = await call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: P.id, token: P.token, provider: 'stripe' } }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.url, /\/__mock\/pay\?session=cs_test_/);
  const sent = stripeCalls.at(-1);
  assert.equal(sent['line_items[0][price_data][unit_amount]'], '1499');
  assert.equal(sent['metadata[case_id]'], P.id);
});

await step('stripe webhook rejects a bad signature, then marks paid and emails once', async () => {
  const { raw } = stripeWebhook(P.id);
  let r = await call(webhook.POST, req('/api/webhook', { method: 'POST', raw, headers: { 'stripe-signature': `t=${Math.floor(Date.now() / 1000)},v1=deadbeef` } }));
  assert.equal(r.status, 400);
  const before = emails.length;
  const ev = stripeWebhook(P.id);
  r = await call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: ev.headers }));
  assert.equal(r.status, 200);
  assert.equal(db.profile_check_cases.find(x => x.id === P.id).status, 'paid');
  assert.equal(emails.length, before + 1);
  const orig = console.log; console.log = () => {};
  await call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: ev.headers }));
  console.log = orig;
  assert.equal(emails.length, before + 1, 'retries do not re-send');
  r = await call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: P.id, token: P.token, provider: 'stripe' } }));
  assert.equal(r.body.already_paid, true);
});

await step('admin: publishing a paid case marks it complete', async () => {
  let r = await adminCall({ action: 'list', filter: 'paid' });
  assert.ok(r.body.cases.some(c => c.id === P.id));
  r = await adminCall({ action: 'publish', id: P.id, report_text: 'Paid report.' });
  assert.equal(r.status, 200);
  assert.equal(db.profile_check_cases.find(x => x.id === P.id).status, 'complete');
});

await step('paystack: NGN amount, wrong amount ignored, good signature accepted', async () => {
  const id = 'PC-NGNPAAA2';
  const token = await seedCase(id);
  let r = await call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: id, token, provider: 'paystack' } }));
  assert.equal(r.status, 200);
  const sent = paystackCalls.at(-1);
  assert.equal(sent.currency, 'NGN');
  assert.equal(sent.amount, SETTINGS.priceNgnKobo);
  let ev = paystackWebhook(id, sent.reference, 100);
  await quietly(() => call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: ev.headers })));
  assert.equal(db.profile_check_cases.find(x => x.id === id).status, 'scanned_unpaid');
  ev = paystackWebhook(id, sent.reference, SETTINGS.priceNgnKobo);
  r = await call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: { 'x-paystack-signature': 'f'.repeat(128) } }));
  assert.equal(r.status, 400);
  await call(webhook.POST, req('/api/webhook', { method: 'POST', raw: ev.raw, headers: ev.headers }));
  assert.equal(db.profile_check_cases.find(x => x.id === id).status, 'paid');
});

await step('without STRIPE_SECRET_KEY: Stripe hidden and refused clearly', async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  const id = 'PC-NSTRPAA2';
  const token = await seedCase(id);
  try {
    let r = await call(status.GET, req('/api/status'));
    assert.deepEqual(r.body.payments, { stripe: false, paystack: true });
    r = (await quietly(() => call(checkout.POST, req('/api/checkout', { method: 'POST', body: { case_id: id, token, provider: 'stripe' } })))).result;
    assert.equal(r.status, 503);
    assert.equal(r.body.code, 'provider_unavailable');
  } finally {
    process.env.STRIPE_SECRET_KEY = saved;
  }
});
SETTINGS.PAYMENTS_ENABLED = false;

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
  const r = await healthCall({ case_id: R.case_id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const h = r.body;
  assert.deepEqual(h.env, { SUPABASE_URL: true, SUPABASE_SERVICE_ROLE_KEY: true, ADMIN_PASSWORD: true });
  assert.deepEqual(h.optional_env, { BRAVE_SEARCH_API_KEY: true, RESEND_API_KEY: true, FORMSPREE_FORM_ID: false });
  assert.equal(h.supabase.key_type, 'service_role');
  assert.equal(h.supabase.columns.ok, true);
  assert.equal(h.supabase.write_test.insert.ok, true);
  assert.equal(h.supabase.write_test.delete.ok, true);
  assert.ok(!('photo_bucket' in h.supabase));
  assert.equal(h.supabase.cases_total, before);
  assert.equal(db.profile_check_cases.length, before, 'test row deleted');
  assert.equal(h.supabase.case_lookup.found, true);
  assert.equal(h.formspree.ok, true);
  assert.equal(h.formspree.form_id, 'xyewqbnp');
  assert.equal(h.formspree.endpoint, 'https://formspree.io/f/xyewqbnp');
  assert.equal(h.ok, true);
  const raw = JSON.stringify(h);
  for (const secret of [process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.ADMIN_PASSWORD]) {
    assert.ok(!raw.includes(secret), 'secret leaked');
  }
});

await step('health: reports missing columns, unknown case, anon key and Formspree errors', async () => {
  mocks.missingColumns.add('lead');
  mocks.formspreeFail = true;
  let out;
  try {
    out = await quietly(() => healthCall({ case_id: 'PC-DFASPXNS' }));
  } finally {
    mocks.missingColumns.delete('lead');
    mocks.formspreeFail = false;
  }
  const h = out.result.body;
  assert.equal(h.ok, false);
  assert.deepEqual(h.supabase.columns.missing, ['lead']);
  assert.match(h.supabase.columns.fix, /profile-check\.sql/);
  assert.equal(h.supabase.case_lookup.found, false);
  assert.equal(h.formspree.ok, false);
  assert.equal(h.formspree.http_status, 500);
  assert.equal(h.formspree.error, 'down');

  const savedKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from('{"role":"anon"}').toString('base64url') + '.x';
  let r;
  try {
    r = await healthCall({ formspree: false }, process.env.ADMIN_PASSWORD, '10.3.0.2');
  } finally {
    process.env.SUPABASE_SERVICE_ROLE_KEY = savedKey;
  }
  assert.equal(r.body.supabase.key_type, 'anon');
  assert.equal(r.body.supabase.key_ok, false);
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

await step('admin list still shows cases on a database without the lead columns', async () => {
  mocks.missingColumns.add('lead').add('lead_at');
  let out;
  try {
    out = await quietly(() => adminCall({ action: 'list', filter: 'all' }));
  } finally {
    mocks.missingColumns.delete('lead'); mocks.missingColumns.delete('lead_at');
  }
  assert.equal(out.result.status, 200);
  assert.ok(out.result.body.cases.length > 0);
  assert.match(out.result.body.warning, /profile-check\.sql/);
});

/* ── VERA chat ── */
const chatCall = (body, headers = {}) => call(chat.POST, req('/api/chat', { method: 'POST', body, headers }));
const convo = { messages: [{ role: 'system', content: 'You are VERA. ' + 'x'.repeat(7700) }, { role: 'assistant', content: 'Hi' }, { role: 'user', content: 'I think my partner is cheating' }] };

await step('chat: widget request format works and returns OpenAI choices', async () => {
  mocks.openaiCalls.length = 0;
  const r = await chatCall(convo);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.choices[0].message.content, "Hi, I'm VERA. What brings you here today?");
  const sent = mocks.openaiCalls[0];
  assert.equal(sent.body.model, 'gpt-4o-mini');
  assert.equal(sent.body.messages.length, 3);
  assert.equal(sent.auth, `Bearer ${process.env.OPENAI_API_KEY}`);
});

await step('chat: rejects foreign origins and bad bodies', async () => {
  assert.equal((await chatCall(convo, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await chatCall({})).status, 400);
  assert.equal((await chatCall({ messages: [{ role: 'hacker', content: 'x' }] })).status, 400);
  assert.equal((await chatCall({ messages: [{ role: 'user', content: 'x'.repeat(40001) }] })).status, 413);
});

await step('chat: OpenAI out of credits → safe error to the browser, real error logged, key never logged', async () => {
  mocks.openaiMode = 'quota';
  let out;
  try { out = await quietly(() => chatCall(convo)); } finally { mocks.openaiMode = 'ok'; }
  assert.equal(out.result.status, 503);
  assert.deepEqual(out.result.body, { error: 'VERA is temporarily unavailable.', code: 'insufficient_quota', retry: false });
  assert.ok(out.logged.some(l => l.includes('[chat] OpenAI error: HTTP 429 insufficient_quota') && l.includes('no credits remaining')));
  assert.ok(!out.logged.join(' ').includes(process.env.OPENAI_API_KEY), 'key not logged');
});

await step('chat: missing key or OpenAI unreachable → clear code, nothing sent with "Bearer undefined"', async () => {
  const saved = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  mocks.openaiCalls.length = 0;
  let out;
  try { out = await quietly(() => chatCall(convo)); } finally { process.env.OPENAI_API_KEY = saved; }
  assert.equal(out.result.status, 503);
  assert.equal(out.result.body.code, 'openai_key_missing');
  assert.equal(mocks.openaiCalls.length, 0);
  assert.ok(out.logged.some(l => l.includes('OPENAI_API_KEY is not set')));
  mocks.openaiMode = 'down';
  try { out = await quietly(() => chatCall(convo)); } finally { mocks.openaiMode = 'ok'; }
  assert.equal(out.result.status, 502);
  assert.equal(out.result.body.code, 'network_error');
});

await step('chat: retry flag drives the widget fallback (offline for account problems, retry for transient ones)', async () => {
  const expect = { quota: false, credits: false, invalid_key: false, ratelimit: true, down: true };
  for (const [mode, retry] of Object.entries(expect)) {
    mocks.openaiMode = mode;
    let out;
    try { out = await quietly(() => chatCall(convo)); } finally { mocks.openaiMode = 'ok'; }
    assert.equal(out.result.body.retry, retry, `${mode} → retry ${retry}`);
  }
  const saved = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  let out;
  try { out = await quietly(() => chatCall(convo)); } finally { process.env.OPENAI_API_KEY = saved; }
  assert.equal(out.result.body.retry, false, 'missing key → offline');
});

await step('chat: widget handles retry:false with an offline fallback that stops calling the API', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /err\.retry = data\.retry !== false/);
  assert.match(html, /if \(veraOffline\) \{[\s\S]*?return;/);
  assert.match(html, /err\.retry === false\) \{\s*veraOffline = true;[\s\S]*?showTextCard\(\);\s*showProfileCheckCard\(\);/);
});

await step('chat: offline VERA shows text + mailto email and a lead form that goes to Formspree', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const config = readFileSync(new URL('../site-config.js', import.meta.url), 'utf8');
  assert.ok(html.includes('Text us at +1 (734) 360-7299 or email <a href="mailto:admin@cheattrace.com" class="vera-mail">admin@cheattrace.com</a>.'));
  assert.match(html, /veraOffline = true;\s*addMsg\('vera', [^\n]*VERA_CONTACT_LINE/, 'first offline reply has both contact options');
  assert.match(html, /if \(veraOffline\) \{\s*addMsg\('vera', [^\n]*VERA_CONTACT_LINE/, 'later offline replies too');
  assert.match(html, /if \(!leadSent\) showLeadFormCard\(\);/);
  assert.match(html, /function showLeadFormCard\(\)[\s\S]*?await submitLead\(lead, history\)[\s\S]*?showLeadCard\(lead\)/);
  assert.match(html, /fetch\(window\.CT_CONFIG_formspreeUrl\(\)/);
  assert.match(config, /FORMSPREE_FORM_ID: 'xyewqbnp'/);
});

await step('health: OpenAI check reports key present, test call status and the fix', async () => {
  let r = await healthCall({ formspree: false });
  assert.deepEqual({ ...r.body.openai }, { key_present: true, ok: true, model: 'gpt-4o-mini', http_status: 200, error_code: null, error: null });
  assert.equal(mocks.openaiCalls.at(-1).body.max_tokens, 1, 'tiny test call');

  mocks.openaiMode = 'quota';
  let out;
  try { out = await quietly(() => healthCall({ formspree: false })); } finally { mocks.openaiMode = 'ok'; }
  let o = out.result.body.openai;
  assert.equal(out.result.body.ok, false);
  assert.equal(o.http_status, 429);
  assert.equal(o.error_code, 'insufficient_quota');
  assert.match(o.error, /no credits remaining/);
  assert.match(o.fix, /Add credits/);

  /* the code the live site actually returns */
  mocks.openaiMode = 'credits';
  try { out = await quietly(() => healthCall({ formspree: false })); } finally { mocks.openaiMode = 'ok'; }
  o = out.result.body.openai;
  assert.equal(o.error_code, 'credit_balance_exhausted');
  assert.match(o.fix, /Add credits/);

  mocks.openaiMode = 'ratelimit';
  try { out = await quietly(() => healthCall({ formspree: false })); } finally { mocks.openaiMode = 'ok'; }
  assert.match(out.result.body.openai.fix, /rate limiting/);

  mocks.openaiMode = 'invalid_key';
  try { out = await quietly(() => healthCall({ formspree: false })); } finally { mocks.openaiMode = 'ok'; }
  o = out.result.body.openai;
  assert.equal(o.http_status, 401);
  assert.equal(o.error_code, 'invalid_api_key');
  assert.match(o.fix, /new secret key/);

  const saved = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try { r = await healthCall({ formspree: false }); } finally { process.env.OPENAI_API_KEY = saved; }
  assert.equal(r.body.openai.key_present, false);
  assert.equal(r.body.openai.ok, true, 'missing key is fallback mode, not a failure');
  assert.equal(r.body.openai.fallback, true);
  assert.equal(r.body.openai.status, 'OpenAI not configured: VERA in fallback mode');
  assert.equal(r.body.openai.error_code, null);
  assert.equal(r.body.ok, true, 'overall health stays green without an OpenAI key');
  assert.ok(!JSON.stringify(r.body).includes('sk-test-mock'), 'key never returned');
});

/* ── abuse limits ── */
await step('rate limit: 5 requests per IP per hour, then 429', async () => {
  for (let i = 0; i < 5; i++) {
    const r = await send(valid, '10.9.9.9');
    assert.equal(r.status, 200, `request ${i + 1}`);
  }
  const r = await send(valid, '10.9.9.9');
  assert.equal(r.status, 429);
  assert.ok(db.profile_check_rate_limits.every(x => !x.ip_hash.includes('10.9.9.9')), 'IPs stored hashed');
});

await step('admin brute force is locked out after 10 failures', async () => {
  for (let i = 0; i < 10; i++) await adminCall({ action: 'login' }, 'wrong', '10.6.6.6');
  const r = await adminCall({ action: 'login' }, process.env.ADMIN_PASSWORD, '10.6.6.6');
  assert.equal(r.status, 429);
});

/* ── cleanup cron (legacy data) ── */
await step('cron requires CRON_SECRET', async () => {
  const r = await call(cron.GET, req('/api/cron-cleanup'));
  assert.equal(r.status, 401);
});

await step('cron deletes legacy photos and stale legacy scans, never requests', async () => {
  const old = new Date(Date.now() - 31 * 86400000).toISOString();
  await seedCase('PC-PHTQAAA2', { status: 'closed', photo_path: 'PC-PHTQAAA2/subject.jpg', photo_delete_after: new Date(Date.now() - 1000).toISOString() });
  bucket.set(`${SETTINGS.photoBucket}/PC-PHTQAAA2/subject.jpg`, 'x');
  const legacy = db.profile_check_cases.find(x => x.id === 'PC-LEGACY22');
  legacy.created_at = old;
  const lead = db.profile_check_cases.find(x => x.id === R.case_id);
  lead.created_at = old;

  const r = await call(cron.GET, req('/api/cron-cleanup', { headers: { authorization: 'Bearer cron-test-secret' } }));
  assert.equal(r.status, 200);
  assert.equal(r.body.photos_deleted, 1);
  assert.equal(r.body.unpaid_cases_deleted, 1);
  assert.equal(bucket.size, 0);
  assert.ok(!db.profile_check_cases.includes(legacy), 'stale legacy scan deleted');
  assert.ok(db.profile_check_cases.includes(lead), 'requests are never auto-deleted');
});

console.log(`\nAll ${passed} checks passed.\n`);
