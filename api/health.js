/* POST /api/health — protected health check for the Profile Check backend.
   Auth: x-admin-password header, same check and lockout as /api/admin.
   Body (optional): { case_id: "PC-XXXXXXXX", formspree: true, openai: true }

   Reports only booleans, HTTP statuses and error text. Never returns or logs
   secrets (keys, passwords). The Supabase host and Formspree form ID are not
   secret (the form ID is in the public homepage HTML). */

import { json, fail, handle, readJson } from './_lib/http.js';
import { adminDenied } from './_lib/adminauth.js';
import { dbSelect, dbInsert, dbDelete, dbCount, supabaseHost, enc } from './_lib/supabase.js';
import { randomToken } from './_lib/crypto.js';
import { validCaseId } from './_lib/cases.js';
import { post } from './_lib/notify.js';
import { chatCompletion, openaiFix, CHAT_MODEL } from './_lib/openai.js';
import { SETTINGS, siteUrl, formspreeFormId } from './_config/settings.js';

/* required for Profile Check requests to work; BRAVE_SEARCH_API_KEY is optional (web search) */
const REQUIRED = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'ADMIN_PASSWORD'];
const OPTIONAL = ['BRAVE_SEARCH_API_KEY', 'RESEND_API_KEY', 'FORMSPREE_FORM_ID'];
const NEW_COLUMNS = ['lead', 'lead_at', 'contacted_at', 'closed_at'];

export const POST = handle(async (req) => {
  if (!process.env.ADMIN_PASSWORD) return fail('ADMIN_PASSWORD is not set on this deployment, so the health check is disabled.', 503);
  const denied = await adminDenied(req);
  if (denied) return denied;

  const body = (await readJson(req)) || {};
  const env = Object.fromEntries(REQUIRED.map(n => [n, Boolean(process.env[n])]));
  const optional_env = Object.fromEntries(OPTIONAL.map(n => [n, Boolean(process.env[n])]));

  const supabase = (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY)
    ? await supabaseChecks(body.case_id)
    : { skipped: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set' };

  const formspree = body.formspree === false ? { skipped: 'not requested' } : await formspreeCheck();
  const openai = body.openai === false ? { skipped: 'not requested' } : await openaiCheck();

  const supabaseOk = !supabase.skipped && supabase.key_ok && supabase.read_cases.ok && supabase.columns.ok &&
    supabase.write_test.insert.ok && supabase.write_test.delete.ok;
  return json({
    ok: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.ADMIN_PASSWORD && supabaseOk &&
      (formspree.skipped || formspree.ok) && (openai.skipped || openai.ok)),
    checked_at: new Date().toISOString(),
    deployment: { vercel_env: process.env.VERCEL_ENV || 'local', site_url: siteUrl() },
    env,
    optional_env,
    supabase,
    formspree,
    openai
  });
});

/* run one step; return { ok, status?, error? } with Supabase's own error text */
async function step(fn) {
  try {
    const value = await fn();
    return { ok: true, ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}) };
  } catch (err) {
    const s = err.supabase;
    return { ok: false, status: s?.status ?? null, error: s ? [s.code, s.message].filter(Boolean).join(': ') : err.message };
  }
}

function keyType() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (key.startsWith('sb_secret_')) return 'secret';
  if (key.startsWith('sb_publishable_')) return 'publishable';
  try {
    const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString());
    return payload.role || 'unknown';
  } catch {
    return 'unknown';
  }
}

async function supabaseChecks(caseId) {
  const type = keyType();
  const out = {
    host: supabaseHost(),
    key_type: type,
    key_ok: type === 'service_role' || type === 'secret',
    key_note: type === 'anon' || type === 'publishable'
      ? 'This is the public anon/publishable key. Use the service_role (secret) key from Project Settings > API.'
      : undefined
  };

  out.read_cases = await step(async () => { await dbSelect('profile_check_cases', 'select=id&limit=1'); });
  out.read_rate_limits = await step(async () => { await dbSelect('profile_check_rate_limits', 'select=id&limit=1'); });
  out.cases_total = out.read_cases.ok ? await dbCount('profile_check_cases').catch(() => null) : null;

  /* which newer columns exist */
  const missing = [];
  if (out.read_cases.ok) {
    for (const col of NEW_COLUMNS) {
      const r = await step(async () => { await dbSelect('profile_check_cases', `select=${col}&limit=1`); });
      if (!r.ok) missing.push(col);
    }
  }
  out.columns = out.read_cases.ok
    ? { ok: missing.length === 0, missing,
        ...(missing.length ? { fix: 'Run supabase/profile-check.sql in the Supabase SQL Editor' } : {}) }
    : { ok: false, error: 'could not read the table' };

  /* write test: insert a throwaway lead row exactly like a real request, then delete it */
  const id = 'HC-' + randomToken(9).replace(/[^A-Za-z0-9]/g, 'x');
  const insert = await step(async () => {
    const { conflict } = await dbInsert('profile_check_cases', {
      id, status: 'lead', client_email: 'health-check@cheattrace.invalid',
      client_token_hash: 'health-check', subject: { health_check: true }, scan: {}, preview: {},
      consent: { health_check: true },
      ...(out.columns.ok ? { lead: { health_check: true }, lead_at: new Date().toISOString() } : {})
    });
    if (conflict) throw new Error('test id already exists');
  });
  const del = insert.ok
    ? await step(async () => { await dbDelete('profile_check_cases', `id=eq.${enc(id)}`); })
    : { ok: false, error: 'nothing to delete' };
  out.write_test = { insert, delete: del,
    ...(insert.ok && !del.ok ? { leftover_row: id } : {}) };

  if (caseId) {
    out.case_lookup = !validCaseId(caseId)
      ? { case_id: caseId, ok: false, error: 'not a valid case ID (format PC-XXXXXXXX)' }
      : await step(async () => {
          const cols = out.columns.ok ? 'id,status,created_at,lead_at' : 'id,status,created_at';
          const rows = await dbSelect('profile_check_cases', `id=eq.${enc(caseId)}&select=${cols}`);
          return rows[0] ? { case_id: caseId, found: true, ...rows[0] } : { case_id: caseId, found: false };
        });
  }
  return out;
}

async function formspreeCheck() {
  const fromEnv = Boolean((process.env.FORMSPREE_FORM_ID || '').trim());
  const formId = formspreeFormId();
  const r = await post({
    formId,
    body: {
      _subject: 'CheatTrace health check: test submission, please ignore',
      source: 'Health check',
      message: 'Test submission from /api/health to confirm Profile Check request emails can be delivered.',
      checked_at: new Date().toISOString()
    }
  });
  return {
    form_id: formId,
    form_id_source: fromEnv ? 'FORMSPREE_FORM_ID' : `default (${SETTINGS.formspreeFormId})`,
    endpoint: `https://formspree.io/f/${formId}`,
    ok: r.ok,
    http_status: r.status,
    error: r.error
  };
}

/* VERA: is the key there, and does a 1-token test completion work?
   No key is a supported setup, not a failure: VERA runs in fallback mode (contact
   options + lead form, no AI replies), so it doesn't turn the overall check red. */
const OPENAI_FALLBACK_STATUS = 'OpenAI not configured: VERA in fallback mode';
async function openaiCheck() {
  const key_present = Boolean((process.env.OPENAI_API_KEY || '').trim());
  if (!key_present) {
    return { key_present, ok: true, fallback: true, status: OPENAI_FALLBACK_STATUS, model: CHAT_MODEL, http_status: null,
      error_code: null, error: null,
      note: 'Visitors get the text/email contact options and a lead form instead of AI replies. To turn VERA on, add OPENAI_API_KEY in Vercel > Settings > Environment Variables (Production), then redeploy.' };
  }
  const r = await chatCompletion([{ role: 'user', content: 'Reply with OK.' }], { maxTokens: 1, temperature: 0, timeoutMs: 15000, tag: 'health' });
  if (r.ok) return { key_present, ok: true, model: CHAT_MODEL, http_status: r.status, error_code: null, error: null };
  return {
    key_present, ok: false, model: CHAT_MODEL, http_status: r.status,
    error_code: r.code || r.type || null, error: r.message,
    fix: openaiFix(r.status, r.code, r.type, r.message)
  };
}
