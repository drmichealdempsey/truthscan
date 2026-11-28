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
const { db, bucket, emails, stripeCalls, paystackCalls } = installMocks({ live: LIVE });

/* ═════════ handlers ═════════ */

const scan = await import('../api/scan.js');
const checkout = await import('../api/checkout.js');
const webhook = await import('../api/webhook.js');
const status = await import('../api/status.js');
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

/* ── pricing & validation ── */
await step('pricing comes from the single config value', async () => {
  const r = await call(checkout.GET, req('/api/checkout'));
  assert.equal(r.body.pricing.usd.display, '$14.99');
  assert.equal(r.body.pricing.usd.amount, SETTINGS.priceUsdCents);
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

  const r = await call(cron.GET, req('/api/cron-cleanup', { headers: { authorization: 'Bearer cron-test-secret' } }));
  assert.equal(r.status, 200);
  assert.equal(r.body.photos_deleted, 1);
  assert.equal(r.body.unpaid_cases_deleted, 1);
  assert.equal(a.photo_path, null);
  assert.ok(a.photo_deleted_at);
  assert.ok(!bucket.has(`${SETTINGS.photoBucket}/${A.case_id}/subject.jpg`));
  assert.ok(!db.profile_check_cases.includes(stale));
  assert.equal(db.profile_check_cases.find(x => x.id === A.case_id).status, 'complete', 'completed case kept');
});

console.log(`\nAll ${passed} checks passed.\n`);
