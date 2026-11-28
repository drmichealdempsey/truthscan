/* Local dev server — serves the static site and runs /api/* handlers the same
   way Vercel does (Web Request → Response). No dependencies.

   Usage:  cp .env.example .env.local   (fill in test keys)
           npm run dev                  → http://localhost:3000

           npm run dev:mock             → same, but every paid service is faked in
                                          memory (no keys needed). Payments go through
                                          a fake checkout page at /__mock/pay and sent
                                          emails are listed at /__mock/emails.
                                          Add --live to probe real platforms.
*/

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
const MOCK = process.argv.includes('--mock');
let mock = null;

/* --payments: try the paid flow locally without editing settings.js */
if (process.argv.includes('--payments')) {
  const { SETTINGS } = await import('../api/_config/settings.js');
  SETTINGS.PAYMENTS_ENABLED = true;
  console.log('PAYMENTS_ENABLED forced on (--payments)');
}

if (MOCK) {
  const m = await import('./mock-services.mjs');
  Object.assign(process.env, m.MOCK_ENV);
  /* --no-stripe: behave like a deploy without Stripe keys (Paystack only) */
  if (process.argv.includes('--no-stripe')) {
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    console.log('Stripe disabled (--no-stripe): Paystack only');
  }
  mock = { ...m, state: m.installMocks({ live: process.argv.includes('--live') }) };
  console.log('MOCK MODE: Supabase, Formspree, Stripe, Paystack, Resend, TinEye and Brave are faked in memory');
  console.log(`admin password: ${m.MOCK_ENV.ADMIN_PASSWORD}`);
}

/* load .env.local then .env (existing env vars win; skipped in mock mode) */
for (const file of MOCK ? [] : ['.env.local', '.env']) {
  const p = path.join(ROOT, file);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  console.log(`loaded ${file}`);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

async function runApi(name, req, res) {
  const file = path.join(ROOT, 'api', `${name}.js`);
  if (!/^[a-z0-9-]+$/.test(name) || !fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end('{"error":"Not found"}');
  }
  const mod = await import(pathToFileURL(file).href);
  const fn = mod[req.method] || (typeof mod.default === 'function' ? mod.default : mod.default?.fetch);
  if (!fn) {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end('{"error":"Method not allowed"}');
  }

  const chunks = [];
  for await (const c of req) chunks.push(c);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', req.socket.remoteAddress || '127.0.0.1');

  const request = new Request(`http://localhost:${PORT}${req.url}`, {
    method: req.method,
    headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks)
  });

  const response = await fn(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}

/* fake hosted checkout + email outbox for mock mode */
async function mockRoute(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === '/__mock/emails') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      formspree_leads: mock.state.formspree.map(f => f.body),
      emails: mock.state.emails.map(e => ({ to: e.to, subject: e.subject, text: e.text }))
    }, null, 2));
  }
  const id = url.searchParams.get('session');
  const s = mock.state.sessions.get(id);
  if (url.pathname !== '/__mock/pay' || !s) {
    res.writeHead(404);
    return res.end('Unknown mock session');
  }

  const stripe = s.provider === 'stripe';
  const caseId = stripe ? s.params['metadata[case_id]'] : s.params.metadata.case_id;
  const cents = stripe ? Number(s.params['line_items[0][price_data][unit_amount]']) : s.params.amount;

  if (req.method === 'POST') {
    const ev = stripe
      ? mock.stripeWebhook(caseId, { id, amount_total: cents })
      : mock.paystackWebhook(caseId, id, cents);
    const { POST } = await import(pathToFileURL(path.join(ROOT, 'api', 'webhook.js')).href);
    await POST(new Request(`http://localhost:${PORT}/api/webhook`, { method: 'POST', headers: ev.headers, body: ev.raw }));
    res.writeHead(303, { Location: stripe ? s.params.success_url : `${s.params.callback_url}&reference=${id}` });
    return res.end();
  }

  const amount = stripe ? `$${(cents / 100).toFixed(2)}` : `NGN ${(cents / 100).toLocaleString()}`;
  const back = stripe ? s.params.cancel_url : '/profile-check.html';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Mock checkout</title>
<body style="font-family:system-ui;background:#f4f4f5;display:grid;place-items:center;min-height:100vh;margin:0">
  <form method="post" style="background:#fff;padding:32px;border-radius:12px;max-width:360px;width:90%;box-shadow:0 4px 20px #0001">
    <p style="margin:0 0 4px;color:#71717a;font-size:13px">MOCK ${s.provider.toUpperCase()} CHECKOUT · no real money</p>
    <h2 style="margin:0 0 16px">${amount}</h2>
    <p style="font-size:14px;color:#52525b">Case ${caseId}</p>
    <button id="mock-pay" style="width:100%;padding:12px;border:0;border-radius:8px;background:#111;color:#fff;font-size:15px;cursor:pointer">Pay (test)</button>
    <p style="text-align:center"><a href="${back}" style="font-size:13px;color:#71717a">Cancel</a></p>
  </form>
</body>`);
}

function serveStatic(req, res) {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(ROOT, rel));
  const blocked = ['/api/', '/scripts/', '/supabase/', '/.env', '/.git'];
  if (!file.startsWith(ROOT) || blocked.some(b => rel.startsWith(b)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  const t = Date.now();
  try {
    const m = req.url.match(/^\/api\/([^/?#]+)/);
    if (m) await runApi(m[1], req, res);
    else if (mock && req.url.startsWith('/__mock/')) await mockRoute(req, res);
    else serveStatic(req, res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('{"error":"Dev server error"}');
  } finally {
    console.log(`${req.method} ${req.url.split('?')[0]} → ${res.statusCode} (${Date.now() - t}ms)`);
  }
}).listen(PORT, () => console.log(`CheatTrace dev server → http://localhost:${PORT}`));
