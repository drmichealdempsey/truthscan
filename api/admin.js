/* POST /api/admin — investigator back office. Every request must carry the
   x-admin-password header, checked here on the server against ADMIN_PASSWORD.
   Actions: login | list | get | save | set_status | publish */

import { json, fail, handle, originAllowed, readJson, requireEnv, HttpError } from './_lib/http.js';
import { randomToken, sha256Hex } from './_lib/crypto.js';
import { dbSelect, dbUpdate, storageSignedUrl, enc } from './_lib/supabase.js';
import { adminDenied } from './_lib/adminauth.js';
import { validCaseId } from './_lib/cases.js';
import { reviewItems, DECISIONS } from './_lib/findings.js';
import { sendEmail, reportEmail } from './_lib/email.js';
import { SETTINGS, siteUrl } from './_config/settings.js';

export const POST = handle(async (req) => {
  if (!originAllowed(req)) return fail('Forbidden', 403);
  requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'ADMIN_PASSWORD');

  /* password check with brute-force protection */
  const denied = await adminDenied(req);
  if (denied) return denied;

  const body = await readJson(req);
  if (!body) return fail('Invalid request.');

  switch (body.action) {
    case 'login':   return json({ ok: true, payments_enabled: SETTINGS.PAYMENTS_ENABLED });
    case 'list':    return list(body);
    case 'get':     return get(body);
    case 'save':    return save(body);
    case 'set_status': return setStatus(body);
    case 'publish': return publish(req, body);
    default:        return fail('Unknown action.');
  }
});

const LIST_FIELDS = 'id,status,created_at,lead_at,contacted_at,closed_at,paid_at,completed_at,client_email,lead,subject,preview,payment_provider,amount,currency';

/* filter → [status, order]. Leads are the main queue; paid/complete remain for when payments are on. */
const FILTERS = {
  lead:      ['lead', 'lead_at.asc'],
  contacted: ['contacted', 'contacted_at.desc'],
  closed:    ['closed', 'closed_at.desc'],
  scans:     ['scanned_unpaid', 'created_at.desc'],
  paid:      ['paid', 'paid_at.asc'],
  complete:  ['complete', 'completed_at.desc'],
  all:       [null, 'created_at.desc']
};

/* columns that exist in every version of the schema (before the lead-flow SQL) */
const BASE_FIELDS = 'id,status,created_at,paid_at,completed_at,client_email,subject,preview,payment_provider,amount,currency';

async function list({ filter = 'lead' }) {
  const [status, orderBy] = FILTERS[filter] || FILTERS.lead;
  const where = status ? `status=eq.${status}&` : '';
  try {
    const rows = await dbSelect('profile_check_cases', `${where}select=${LIST_FIELDS}&order=${orderBy}&limit=200`);
    return json({ cases: rows });
  } catch (err) {
    /* an older database without the lead columns: still show the cases, and say why */
    if (err.supabase?.status !== 400) throw err;
    const safeOrder = orderBy.startsWith('lead_at') || orderBy.startsWith('contacted_at') || orderBy.startsWith('closed_at') ? 'created_at.desc' : orderBy;
    const rows = status && ['lead', 'contacted', 'closed'].includes(status)
      ? []
      : await dbSelect('profile_check_cases', `${where}select=${BASE_FIELDS}&order=${safeOrder}&limit=200`);
    return json({
      cases: rows,
      warning: `The database is missing columns (${err.supabase.message}). Run supabase/profile-check.sql in the Supabase SQL Editor. Until then, leads cannot be saved.`
    });
  }
}

/* lead pipeline: lead → contacted → closed (any order, so a case can be reopened) */
const LEAD_STATUSES = ['lead', 'contacted', 'closed'];

async function setStatus({ id, status }) {
  if (!LEAD_STATUSES.includes(status)) throw new HttpError('Unknown status.');
  const row = await loadCase(id);
  if (!LEAD_STATUSES.includes(row.status)) throw new HttpError('Only leads can be moved between lead, contacted and closed.');
  const now = new Date();
  const patch = { status };
  if (status === 'contacted') patch.contacted_at = now.toISOString();
  if (status === 'closed') {
    patch.closed_at = now.toISOString();
    /* closing a lead starts the same 30-day photo clock as completing a report */
    if (row.photo_path && !row.photo_delete_after) {
      patch.photo_delete_after = new Date(now.getTime() + SETTINGS.photoRetentionDaysAfterComplete * 86400000).toISOString();
    }
  }
  await dbUpdate('profile_check_cases', `id=eq.${enc(row.id)}`, patch);
  return json({ ok: true, status, ...patch });
}

async function loadCase(id) {
  if (!validCaseId(id)) throw new HttpError('Case not found.', 404);
  const rows = await dbSelect('profile_check_cases', `id=eq.${enc(id)}&select=*`);
  if (!rows[0]) throw new HttpError('Case not found.', 404);
  return rows[0];
}

async function get({ id }) {
  const row = await loadCase(id);
  const photo_url = row.photo_path ? await storageSignedUrl(SETTINGS.photoBucket, row.photo_path) : null;
  delete row.client_token_hash;
  delete row.report_token_hash;
  return json({
    case: row,
    photo_url,
    items: reviewItems(row.scan, row.review?.decisions)
  });
}

function cleanReview(body) {
  const text = typeof body.report_text === 'string' ? body.report_text : '';
  if (text.length > 20000) throw new HttpError('Report text is too long (20,000 characters max).');
  const decisions = {};
  const given = body.decisions && typeof body.decisions === 'object' ? body.decisions : {};
  for (const [k, v] of Object.entries(given).slice(0, 3000)) {
    if (typeof k === 'string' && k.length <= 300 && DECISIONS.includes(v) && v !== 'unreviewed') {
      decisions[k] = v;
    }
  }
  return { report_text: text, review: { decisions, updated_at: new Date().toISOString() } };
}

async function save(body) {
  const row = await loadCase(body.id);
  await dbUpdate('profile_check_cases', `id=eq.${enc(row.id)}`, cleanReview(body));
  return json({ ok: true });
}

/* publishing (or re-publishing) a written report is optional. It issues a fresh private
   link and emails it (if Resend is configured). Leads keep their lead / contacted / closed
   status; paid cases move to complete. */
async function publish(req, body) {
  const row = await loadCase(body.id);
  if (row.status === 'scanned_unpaid') {
    throw new HttpError('This person has not asked to be contacted yet, so there is no one to send a report to.');
  }
  const review = cleanReview(body);
  if (!review.report_text.trim()) throw new HttpError('Write the report before publishing.');

  const token = randomToken();
  const now = new Date();
  const deleteAfter = new Date(now.getTime() + SETTINGS.photoRetentionDaysAfterComplete * 86400000);
  await dbUpdate('profile_check_cases', `id=eq.${enc(row.id)}`, {
    ...review,
    status: row.status === 'paid' ? 'complete' : row.status,
    completed_at: row.completed_at || now.toISOString(),
    report_token_hash: await sha256Hex(token),
    photo_delete_after: row.photo_path ? deleteAfter.toISOString() : null
  });

  const base = process.env.SITE_URL ? siteUrl() : (req.headers.get('origin') || siteUrl());
  const link = `${base}/report.html?case=${enc(row.id)}&token=${enc(token)}`;
  const sent = await sendEmail({ to: row.client_email, ...reportEmail(row.id, link) });
  return json({ ok: true, link, emailed: !!sent.ok });
}
