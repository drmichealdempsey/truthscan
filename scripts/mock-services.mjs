/* In-memory fakes for every paid external service the Profile Check backend uses.
   They follow the real APIs closely enough to exercise the real /api handlers.
   Used by scripts/test-flow.mjs and by `npm run dev:mock`.
   NOTHING in here is used in production. */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';

export const MOCK_ENV = {
  SUPABASE_URL: 'https://mock-project.supabase.test',
  /* shaped like a real service_role JWT (fake signature) so key-type checks work */
  SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from('{"role":"service_role","ref":"mock"}').toString('base64url') + '.mock-signature',
  STRIPE_SECRET_KEY: 'sk_test_mock',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_secret',
  PAYSTACK_SECRET_KEY: 'sk_test_paystack_mock',
  BRAVE_SEARCH_API_KEY: 'brave-test',
  OPENAI_API_KEY: 'sk-test-mock-openai-key-0123456789',
  RESEND_API_KEY: 're_test',
  ADMIN_PASSWORD: 'correct horse battery staple',
  CRON_SECRET: 'cron-test-secret',
  SITE_URL: 'http://localhost:3000'
};

export function installMocks() {
  const state = {
    db: { profile_check_cases: [], profile_check_rate_limits: [] },
    bucket: new Map(),
    emails: [],
    formspree: [],        /* request notifications posted to Formspree */
    braveCalls: [],       /* web search queries sent to Brave */
    openaiCalls: [],      /* chat completions sent to OpenAI */
    openaiMode: 'ok',     /* ok | quota | credits | ratelimit | invalid_key | down */
    formspreeFail: false, /* set true to simulate a Formspree outage */
    missingColumns: new Set(), /* columns the fake database rejects, like a schema that wasn't migrated */
    failInserts: false,        /* set true to make every case insert fail (500) */
    stripeCalls: [],
    paystackCalls: [],
    sessions: new Map()   /* fake hosted-checkout sessions, by id */
  };
  let rlSeq = 1;

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method || 'GET').toUpperCase();
    const reply = (body, status = 200) =>
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status, headers: { 'Content-Type': 'application/json' }
      });

    if (url.host === 'mock-project.supabase.test') return supabase(url, method, init, reply);

    if (url.host === 'api.stripe.com') {
      const p = Object.fromEntries(new URLSearchParams(init.body));
      state.stripeCalls.push(p);
      const id = 'cs_test_' + crypto.randomBytes(6).toString('hex');
      state.sessions.set(id, { provider: 'stripe', params: p });
      return reply({ id, url: `${process.env.SITE_URL}/__mock/pay?session=${id}` });
    }

    if (url.host === 'api.paystack.co') {
      const b = JSON.parse(init.body);
      state.paystackCalls.push(b);
      state.sessions.set(b.reference, { provider: 'paystack', params: b });
      return reply({ status: true, data: { authorization_url: `${process.env.SITE_URL}/__mock/pay?session=${b.reference}`, reference: b.reference } });
    }

    if (url.host === 'api.openai.com') {
      const b = JSON.parse(init.body);
      state.openaiCalls.push({ auth: init.headers.Authorization, body: b });
      if (state.openaiMode === 'quota') return reply({ error: { message: 'You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.', type: 'insufficient_quota', code: 'insufficient_quota' } }, 429);
      if (state.openaiMode === 'credits') return reply({ error: { message: 'You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.', type: 'insufficient_quota', code: 'credit_balance_exhausted' } }, 429);
      if (state.openaiMode === 'ratelimit') return reply({ error: { message: 'Rate limit reached for gpt-4o-mini.', type: 'requests', code: 'rate_limit_exceeded' } }, 429);
      if (state.openaiMode === 'invalid_key') return reply({ error: { message: 'Incorrect API key provided: sk-test***', type: 'invalid_request_error', code: 'invalid_api_key' } }, 401);
      if (state.openaiMode === 'down') throw new TypeError('fetch failed');
      return reply({ id: 'chatcmpl-mock', object: 'chat.completion', model: b.model,
        choices: [{ index: 0, message: { role: 'assistant', content: "Hi, I'm VERA. What brings you here today?" }, finish_reason: 'stop' }] });
    }

    if (url.host === 'formspree.io') {
      if (state.formspreeFail) return reply({ error: 'down' }, 500);
      state.formspree.push({ path: url.pathname, headers: init.headers, body: JSON.parse(init.body) });
      return reply({ ok: true, next: 'https://formspree.io/thanks' });
    }

    if (url.host === 'api.resend.com') {
      state.emails.push(JSON.parse(init.body));
      return reply({ id: 'email_' + state.emails.length });
    }

    if (url.host === 'api.search.brave.com') {
      state.braveCalls.push(url.searchParams.get('q'));
      return reply({ web: { results: [
        { title: 'Jane, 29 — Austin runner club', url: 'https://club.test/members/jane', description: 'Jane from Austin joined in 2025' },
        { title: 'Jane Austen novels', url: 'https://books.test/austen', description: 'Classic literature' },
        { title: 'Austin events', url: 'https://events.test/austin', description: 'Things to do' }
      ] } });
    }

    /* nothing else should be called while mocked */
    throw new Error(`unexpected network call in mock mode: ${url.host}`);
  };

  /* minimal PostgREST + Storage emulation */
  function supabase(url, method, init, reply) {
    assert.equal(init.headers.apikey, MOCK_ENV.SUPABASE_SERVICE_ROLE_KEY);
    const parts = url.pathname.split('/').filter(Boolean);

    if (parts[0] === 'storage') {
      if (parts[2] === 'bucket' && method === 'GET') return reply({ id: parts[3], name: parts[3], public: false });
      if (parts[2] === 'object' && parts[3] === 'sign') return reply({ signedURL: `/object/sign/${parts.slice(4).join('/')}?token=x` });
      if (parts[2] === 'object' && method === 'POST') { state.bucket.set(parts.slice(3).join('/'), init.body); return reply({ Key: parts.join('/') }); }
      if (parts[2] === 'object' && method === 'DELETE') {
        const { prefixes } = JSON.parse(init.body);
        prefixes.forEach(p => state.bucket.delete(`${parts[3]}/${p}`));
        return reply(prefixes.map(name => ({ name })));
      }
    }

    const name = parts[2];
    const table = state.db[name];
    assert.ok(table, 'unknown table ' + name);
    const filters = [...url.searchParams.entries()].filter(([k]) => !['select', 'order', 'limit'].includes(k));
    const match = row => filters.every(([k, expr]) => {
      const v = row[k];
      if (expr === 'not.is.null') return v != null;
      if (expr === 'is.null') return v == null;
      const [op, ...rest] = expr.split('.');
      const val = rest.join('.');
      switch (op) {
        case 'eq':  return String(v) === val;
        case 'gte': return v != null && v >= val;
        case 'lte': return v != null && v <= val;
        case 'lt':  return v != null && v < val;
        case 'in':  return val.replace(/^\(|\)$/g, '').split(',').includes(String(v));
        default: throw new Error('unsupported op ' + op);
      }
    });
    const pick = row => {
      const sel = url.searchParams.get('select');
      if (!sel || sel === '*') return structuredClone(row);
      return Object.fromEntries(sel.split(',').map(f => [f, row[f] ?? null]));
    };

    const sel = (url.searchParams.get('select') || '').split(',');
    const missingSel = sel.find(c => state.missingColumns.has(c));
    if (missingSel) return reply({ code: '42703', message: `column profile_check_cases.${missingSel} does not exist` }, 400);

    if (method === 'GET') {
      const rows = table.filter(match);
      const order = url.searchParams.get('order');
      if (order) {
        const [f, dir] = order.split('.');
        rows.sort((a, b) => (a[f] > b[f] ? 1 : -1) * (dir === 'desc' ? -1 : 1));
      }
      const res = reply(rows.slice(0, Number(url.searchParams.get('limit') || 1000)).map(pick));
      if (/count=exact/.test(init.headers?.Prefer || '')) res.headers.set('Content-Range', `0-0/${rows.length}`);
      return res;
    }
    if (method === 'POST') {
      if (state.failInserts && name === 'profile_check_cases') return reply({ code: 'XX000', message: 'mock insert failure' }, 500);
      const row = JSON.parse(init.body);
      if (row.id && table.some(r => r.id === row.id)) return reply({ code: '23505' }, 409);
      table.push({
        created_at: new Date().toISOString(),
        ...(name === 'profile_check_rate_limits'
          ? { id: rlSeq++ }
          : { review: {}, report_text: null, report_token_hash: null, photo_delete_after: null, photo_deleted_at: null, paid_at: null, completed_at: null }),
        ...row
      });
      return new Response(null, { status: 201 });
    }
    if (method === 'PATCH') {
      const patch = JSON.parse(init.body);
      const bad = Object.keys(patch).find(k => state.missingColumns.has(k));
      if (bad) return reply({ code: 'PGRST204', message: `Could not find the '${bad}' column` }, 400);
      const rows = table.filter(match);
      rows.forEach(r => Object.assign(r, patch, { updated_at: new Date().toISOString() }));
      return reply(rows.map(r => structuredClone(r)));
    }
    if (method === 'DELETE') {
      const keep = table.filter(r => !match(r));
      table.length = 0;
      table.push(...keep);
      return new Response(null, { status: 204 });
    }
    throw new Error('unsupported ' + method);
  }

  return state;
}

/* signed webhook payloads, exactly as Stripe / Paystack would send them */
export function stripeWebhook(caseId, overrides = {}) {
  const raw = JSON.stringify({
    id: 'evt_test', type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_x', client_reference_id: caseId, metadata: { case_id: caseId },
      payment_status: 'paid', amount_total: 1499, currency: 'usd', ...overrides } }
  });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex');
  return { raw, headers: { 'stripe-signature': `t=${t},v1=${sig}` } };
}

export function paystackWebhook(caseId, reference, amount) {
  const raw = JSON.stringify({ event: 'charge.success', data: { status: 'success', reference, amount, currency: 'NGN', metadata: { case_id: caseId } } });
  return { raw, headers: { 'x-paystack-signature': crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(raw).digest('hex') } };
}
