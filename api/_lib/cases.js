/* case lookups shared by the client-facing endpoints */

import { dbSelect, enc } from './supabase.js';
import { sha256Hex, safeEqual } from './crypto.js';
import { HttpError } from './http.js';

const CASE_ID_RE = /^PC-[23456789A-HJ-NP-Z]{8}$/;

export function validCaseId(id) {
  return typeof id === 'string' && CASE_ID_RE.test(id);
}

/* fetch a case and check a client-held token against the stored hash */
export async function caseWithToken(caseId, token, hashField, select = '*') {
  if (!validCaseId(caseId) || typeof token !== 'string' || token.length < 20) {
    throw new HttpError('Case not found.', 404);
  }
  const rows = await dbSelect('profile_check_cases', `id=eq.${enc(caseId)}&select=${select},${hashField}`);
  const row = rows[0];
  if (!row || !row[hashField] || !safeEqual(row[hashField], await sha256Hex(token))) {
    throw new HttpError('Case not found.', 404);
  }
  return row;
}
