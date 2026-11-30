/* shared admin authentication: x-admin-password header checked against ADMIN_PASSWORD,
   with brute-force lockout per IP. Used by /api/admin and /api/health. */

import { fail, clientIp } from './http.js';
import { safeEqual } from './crypto.js';
import { isLimited, recordHit } from './ratelimit.js';
import { SETTINGS } from '../_config/settings.js';

/* returns a Response to send back if the request is NOT allowed, otherwise null */
export async function adminDenied(req) {
  const ip = clientIp(req);
  /* the lockout counter lives in Supabase. If Supabase itself is broken, still check the
     password so the health check can report the problem (the password is still required). */
  let limiterUp = true;
  try {
    if (await isLimited('admin_fail', ip, SETTINGS.adminFailsPerHourPerIp)) {
      return fail('Too many failed attempts. Try again in an hour.', 429);
    }
  } catch {
    limiterUp = false;
  }
  if (!safeEqual(req.headers.get('x-admin-password') || '', process.env.ADMIN_PASSWORD)) {
    if (limiterUp) await recordHit('admin_fail', ip).catch(() => {});
    return fail('Wrong password.', 401);
  }
  return null;
}
