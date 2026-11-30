/* minimal Supabase client over REST (PostgREST + Storage). Server-side only:
   uses the service role key, which bypasses row level security. */

import { HttpError } from './http.js';

function base() {
  return (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
}

function headers(extra = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { apikey: key, Authorization: `Bearer ${key}`, ...extra };
}

/* the error keeps Supabase's own status / code / message (never the key) so callers
   and the health check can say exactly what went wrong */
async function check(res, what) {
  if (res.ok) return res;
  const text = await res.text().catch(() => '');
  console.error(`Supabase ${what} failed:`, res.status, text.slice(0, 1000));
  let body = {};
  try { body = JSON.parse(text); } catch {}
  const err = new HttpError('Storage error. Please try again.', 502);
  err.supabase = { what, status: res.status, code: body.code || null, message: String(body.message || body.error || text).slice(0, 300) };
  throw err;
}

export function supabaseHost() {
  try { return new URL(base()).host; } catch { return null; }
}

/* query is a PostgREST query string, e.g. "id=eq.PC-123&select=*" */
export async function dbSelect(table, query) {
  const res = await fetch(`${base()}/rest/v1/${table}?${query}`, { headers: headers() });
  await check(res, `select ${table}`);
  return res.json();
}

export async function dbInsert(table, row) {
  const res = await fetch(`${base()}/rest/v1/${table}`, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
    body: JSON.stringify(row)
  });
  if (res.status === 409) return { conflict: true };
  await check(res, `insert ${table}`);
  return { conflict: false };
}

/* returns the updated rows (empty array if the filter matched nothing) */
export async function dbUpdate(table, query, patch) {
  const res = await fetch(`${base()}/rest/v1/${table}?${query}`, {
    method: 'PATCH',
    headers: headers({ 'Content-Type': 'application/json', Prefer: 'return=representation' }),
    body: JSON.stringify(patch)
  });
  await check(res, `update ${table}`);
  return res.json();
}

export async function dbDelete(table, query) {
  const res = await fetch(`${base()}/rest/v1/${table}?${query}`, {
    method: 'DELETE',
    headers: headers({ Prefer: 'return=minimal' })
  });
  await check(res, `delete ${table}`);
}

export async function storageUpload(bucket, path, bytes, contentType) {
  const res = await fetch(`${base()}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST',
    headers: headers({ 'Content-Type': contentType, 'x-upsert': 'true' }),
    body: bytes
  });
  await check(res, 'storage upload');
}

export async function storageRemove(bucket, paths) {
  if (!paths.length) return;
  const res = await fetch(`${base()}/storage/v1/object/${bucket}`, {
    method: 'DELETE',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefixes: paths })
  });
  await check(res, 'storage remove');
}

/* short-lived signed URL so the admin can view a private photo */
export async function storageSignedUrl(bucket, path, expiresIn = 3600) {
  const res = await fetch(`${base()}/storage/v1/object/sign/${bucket}/${path}`, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ expiresIn })
  });
  if (!res.ok) return null;
  const data = await res.json();
  const signed = data.signedURL || data.signedUrl;
  return signed ? `${base()}/storage/v1${signed}` : null;
}

/* row count without fetching rows (PostgREST Content-Range header) */
export async function dbCount(table, query = '') {
  const res = await fetch(`${base()}/rest/v1/${table}?select=id${query ? '&' + query : ''}&limit=1`, {
    headers: headers({ Prefer: 'count=exact' })
  });
  await check(res, `count ${table}`);
  const range = res.headers.get('content-range') || '';
  const total = Number(range.split('/')[1]);
  return Number.isFinite(total) ? total : null;
}

export async function storageBucket(bucket) {
  const res = await fetch(`${base()}/storage/v1/bucket/${bucket}`, { headers: headers() });
  await check(res, 'storage bucket');
  return res.json();
}

export const enc = encodeURIComponent;
