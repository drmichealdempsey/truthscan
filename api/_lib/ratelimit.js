/* IP rate limiting backed by Supabase so it works across serverless instances.
   IPs are stored only as salted SHA-256 hashes. */

import { dbSelect, dbInsert, enc } from './supabase.js';
import { sha256Hex } from './crypto.js';

async function ipHash(ip) {
  const salt = process.env.SUPABASE_SERVICE_ROLE_KEY || 'cheattrace';
  return sha256Hex(`${salt.slice(-16)}:${ip}`);
}

/* returns true if this IP has already used up `limit` events of `kind` in the last hour */
export async function isLimited(kind, ip, limit) {
  const hash = await ipHash(ip);
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const rows = await dbSelect(
    'profile_check_rate_limits',
    `select=id&kind=eq.${enc(kind)}&ip_hash=eq.${hash}&created_at=gte.${enc(since)}&limit=${limit + 1}`
  );
  return rows.length >= limit;
}

export async function recordHit(kind, ip) {
  const hash = await ipHash(ip);
  await dbInsert('profile_check_rate_limits', { kind, ip_hash: hash });
}
