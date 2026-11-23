/* GET /api/cron-cleanup — daily privacy cleanup, triggered by Vercel Cron (see vercel.json).
   1. deletes subject photos 30 days after a case is complete
   2. deletes unpaid scans (and their photos) after 30 days
   3. prunes rate-limit rows older than 2 days
   Vercel sends "Authorization: Bearer $CRON_SECRET" automatically when CRON_SECRET is set. */

import { json, fail, handle, requireEnv } from './_lib/http.js';
import { safeEqual } from './_lib/crypto.js';
import { dbSelect, dbUpdate, dbDelete, storageRemove, enc } from './_lib/supabase.js';
import { SETTINGS } from './_config/settings.js';

export const GET = handle(async (req) => {
  requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CRON_SECRET');
  if (!safeEqual(req.headers.get('authorization') || '', `Bearer ${process.env.CRON_SECRET}`)) {
    return fail('Unauthorized', 401);
  }

  const now = new Date().toISOString();

  /* 1 — photos past their delete date */
  const due = await dbSelect(
    'profile_check_cases',
    `select=id,photo_path&photo_path=not.is.null&photo_delete_after=lte.${enc(now)}&limit=500`
  );
  await storageRemove(SETTINGS.photoBucket, due.map(r => r.photo_path));
  for (const r of due) {
    await dbUpdate('profile_check_cases', `id=eq.${enc(r.id)}`, {
      photo_path: null,
      photo_deleted_at: now
    });
  }

  /* 2 — stale unpaid scans */
  const cutoff = new Date(Date.now() - SETTINGS.unpaidCaseRetentionDays * 86400000).toISOString();
  const stale = await dbSelect(
    'profile_check_cases',
    `select=id,photo_path&status=eq.scanned_unpaid&created_at=lt.${enc(cutoff)}&limit=500`
  );
  await storageRemove(SETTINGS.photoBucket, stale.filter(r => r.photo_path).map(r => r.photo_path));
  if (stale.length) {
    await dbDelete('profile_check_cases', `id=in.(${stale.map(r => enc(r.id)).join(',')})`);
  }

  /* 3 — old rate limit rows */
  const rlCutoff = new Date(Date.now() - 2 * 86400000).toISOString();
  await dbDelete('profile_check_rate_limits', `created_at=lt.${enc(rlCutoff)}`);

  return json({ photos_deleted: due.length, unpaid_cases_deleted: stale.length });
});
