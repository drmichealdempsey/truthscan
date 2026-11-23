/* POST /api/admin — investigator back office. Every request must carry the
   x-admin-password header, checked here on the server against ADMIN_PASSWORD.
   Actions: login | list | get | save | publish */

import { json, fail, handle, originAllowed, clientIp, readJson, requireEnv, HttpError } from './_lib/http.js';
import { safeEqual, randomToken, sha256Hex } from './_lib/crypto.js';
import { dbSelect, dbUpdate, storageSignedUrl, enc } from './_lib/supabase.js';
import { isLimited, recordHit } from './_lib/ratelimit.js';
import { validCaseId } from './_lib/cases.js';
import { reviewItems, DECISIONS } from './_lib/findings.js';
import { sendEmail, reportEmail } from './_lib/email.js';
import { SETTINGS, siteUrl } from './_config/settings.js';

export const POST = handle(async (req) => {
  if (!originAllowed(req)) return fail('Forbidden', 403);
  requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'ADMIN_PASSWORD');

  /* password check with brute-force protection */
  const ip = clientIp(req);
  if (await isLimited('admin_fail', ip, SETTINGS.adminFailsPerHourPerIp)) {
    return fail('Too many failed attempts. Try again in an hour.', 429);
  }
  if (!safeEqual(req.headers.get('x-admin-password') || '', process.env.ADMIN_PASSWORD)) {
    await recordHit('admin_fail', ip);
    return fail('Wrong password.', 401);
  }

  const body = await readJson(req);
  if (!body) return fail('Invalid request.');

  switch (body.action) {
    case 'login':   return json({ ok: true });
    case 'list':    return list(body);
    case 'get':     return get(body);
    case 'save':    return save(body);
    case 'publish': return publish(req, body);
    default:        return fail('Unknown action.');
  }
});

const LIST_FIELDS = 'id,status,created_at,paid_at,completed_at,client_email,subject,preview,payment_provider,amount,currency';

async function list({ filter = 'paid' }) {
  const status = { paid: 'paid', complete: 'complete', unpaid: 'scanned_unpaid' }[filter];
  const where = status ? `status=eq.${status}&` : '';
  const orderBy = filter === 'paid' ? 'paid_at.asc' : 'created_at.desc';
  const rows = await dbSelect('profile_check_cases', `${where}select=${LIST_FIELDS}&order=${orderBy}&limit=200`);
  return json({ cases: rows });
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

/* publishing (or re-publishing) issues a fresh private link and emails it */
async function publish(req, body) {
  const row = await loadCase(body.id);
  if (!['paid', 'complete'].includes(row.status)) {
    throw new HttpError('Only paid cases can be published.');
  }
  const review = cleanReview(body);
  if (!review.report_text.trim()) throw new HttpError('Write the report before publishing.');

  const token = randomToken();
  const now = new Date();
  const deleteAfter = new Date(now.getTime() + SETTINGS.photoRetentionDaysAfterComplete * 86400000);
  await dbUpdate('profile_check_cases', `id=eq.${enc(row.id)}`, {
    ...review,
    status: 'complete',
    completed_at: row.completed_at || now.toISOString(),
    report_token_hash: await sha256Hex(token),
    photo_delete_after: row.photo_path ? deleteAfter.toISOString() : null
  });

  const base = process.env.SITE_URL ? siteUrl() : (req.headers.get('origin') || siteUrl());
  const link = `${base}/report.html?case=${enc(row.id)}&token=${enc(token)}`;
  const sent = await sendEmail({ to: row.client_email, ...reportEmail(row.id, link) });
  return json({ ok: true, link, emailed: !!sent.ok });
}
