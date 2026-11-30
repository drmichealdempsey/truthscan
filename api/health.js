/* POST /api/health — protected health check for the Profile Check backend.
   Auth: x-admin-password header, same check and lockout as /api/admin.
   Body (optional): { case_id: "PC-XXXXXXXX", formspree: true }

   Reports only booleans, HTTP statuses and error text. Never returns or logs
   secrets (keys, passwords). The Supabase host and Formspree form ID are not
   secret (the form ID is in the public homepage HTML). */

import { json, fail, handle, readJson } from './_lib/http.js';
import { adminDenied } from './_lib/adminauth.js';
import { dbSelect, dbInsert, dbUpdate, dbDelete, dbCount, storageBucket, supabaseHost, enc } from './_lib/supabase.js';
import { randomToken } from './_lib/crypto.js';
import { validCaseId } from './_lib/cases.js';
import { post } from './_lib/notify.js';
import { SETTINGS, siteUrl } from './_config/settings.js';

const REQUIRED = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'ADMIN_PASSWORD', 'FORMSPREE_SCAN_FORM_ID'];
const NEW_COLUMNS = ['lead', 'lead_at', 'contacted_at', 'closed_at', 'scan_notified'];

export const POST = handle(async (req) => {
  if (!process.env.ADMIN_PASSWORD) return fail('ADMIN_PASSWORD is not set on this deployment, so the health check is disabled.', 503);
  const denied = await adminDenied(req);
  if (denied) return denied;

  const body = (await readJson(req)) || {};
  const env = Object.fromEntries(REQUIRED.map(n => [n, Boolean(process.env[n])]));

  const supabase = (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY)
    ? await supabaseChecks(body.case_id)
    : { skipped: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set' };

  const formspree = body.formspree === false ? { skipped: 'not requested' } : await formspreeCheck();

  const supabaseOk = !supabase.skipped && supabase.key_ok && supabase.read_cases.ok && supabase.columns.ok &&
    supabase.write_test.insert.ok && supabase.write_test.delete.ok;
  return json({
    ok: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.ADMIN_PASSWORD && supabaseOk && (formspree.skipped || formspree.ok)),
    checked_at: new Date().toISOString(),
    deployment: { vercel_env: process.env.VERCEL_ENV || 'local', site_url: siteUrl() },
    env,
    supabase,
    formspree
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
    ? { ok: missing.length === 0, missing, scan_notified_exists: !missing.includes('scan_notified'),
        ...(missing.length ? { fix: 'Run supabase/profile-check.sql in the Supabase SQL Editor' } : {}) }
    : { ok: false, error: 'could not read the table' };

  /* write test: insert a throwaway row, update it, delete it */
  const id = 'HC-' + randomToken(9).replace(/[^A-Za-z0-9]/g, 'x');
  const insert = await step(async () => {
    const { conflict } = await dbInsert('profile_check_cases', {
      id, status: 'scanned_unpaid', client_email: 'health-check@cheattrace.invalid',
      client_token_hash: 'health-check', subject: { health_check: true }, scan: {}, preview: {},
      consent: { health_check: true }
    });
    if (conflict) throw new Error('test id already exists');
  });
  const update = insert.ok && out.columns.scan_notified_exists
    ? await step(async () => { await dbUpdate('profile_check_cases', `id=eq.${enc(id)}`, { scan_notified: true }); })
    : { ok: false, error: insert.ok ? 'scan_notified column missing' : 'insert failed' };
  const del = insert.ok
    ? await step(async () => { await dbDelete('profile_check_cases', `id=eq.${enc(id)}`); })
    : { ok: false, error: 'nothing to delete' };
  out.write_test = { insert, update_scan_notified: update, delete: del,
    ...(insert.ok && !del.ok ? { leftover_row: id } : {}) };

  out.photo_bucket = await step(async () => {
    const b = await storageBucket(SETTINGS.photoBucket);
    return { private: b.public === false };
  });

  if (caseId) {
    out.case_lookup = !validCaseId(caseId)
      ? { case_id: caseId, ok: false, error: 'not a valid case ID (format PC-XXXXXXXX)' }
      : await step(async () => {
          const cols = out.columns.scan_notified_exists ? 'id,status,created_at,scan_notified' : 'id,status,created_at';
          const rows = await dbSelect('profile_check_cases', `id=eq.${enc(caseId)}&select=${cols}`);
          return rows[0] ? { case_id: caseId, found: true, ...rows[0] } : { case_id: caseId, found: false };
        });
  }
  return out;
}

async function formspreeCheck() {
  const fromEnv = Boolean(process.env.FORMSPREE_SCAN_FORM_ID);
  const formId = process.env.FORMSPREE_SCAN_FORM_ID || SETTINGS.formspreeFormId;
  const r = await post({
    formId,
    body: {
      _subject: 'CheatTrace health check: test submission, please ignore',
      source: 'Health check',
      message: 'Test submission from /api/health to confirm scan emails can be delivered.',
      checked_at: new Date().toISOString()
    }
  });
  return {
    form_id: formId,
    form_id_source: fromEnv ? 'FORMSPREE_SCAN_FORM_ID' : `default (${SETTINGS.formspreeFormId}); FORMSPREE_SCAN_FORM_ID is not set`,
    endpoint: `https://formspree.io/f/${formId}`,
    ok: r.ok,
    http_status: r.status,
    error: r.error
  };
}
