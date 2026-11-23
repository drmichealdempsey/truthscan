/* shared HTTP helpers for the Profile Check endpoints */

import { ALLOWED_ORIGINS } from '../_config/settings.js';

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

export function fail(message, status = 400) {
  return json({ error: message }, status);
}

/* allow listed origins, plus same-origin requests (covers Vercel preview URLs) */
export function originAllowed(req) {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  try {
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function clientIp(req) {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

export async function readJson(req) {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/* throw-able error that carries an HTTP status */
export class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/* wrap a handler so thrown HttpErrors become clean JSON responses */
export function handle(fn) {
  return async (req) => {
    try {
      return await fn(req);
    } catch (err) {
      if (err instanceof HttpError) return fail(err.message, err.status);
      console.error('[profile-check]', err);
      return fail('Something went wrong on our side. Please try again.', 500);
    }
  };
}

export function requireEnv(...names) {
  const missing = names.filter(n => !process.env[n]);
  if (missing.length) {
    console.error('Missing environment variables:', missing.join(', '));
    throw new HttpError('This service is not configured yet.', 503);
  }
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
