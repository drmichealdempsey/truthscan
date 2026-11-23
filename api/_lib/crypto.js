/* small Web Crypto helpers — no dependencies */

const enc = new TextEncoder();

export function randomToken(bytes = 32) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/* case IDs like PC-7K3M9QX2 (no 0/O/1/I to avoid misreading) */
export function newCaseId() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const b = crypto.getRandomValues(new Uint8Array(8));
  let id = '';
  for (const x of b) id += alphabet[x % alphabet.length];
  return 'PC-' + id;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return toHex(digest);
}

export async function hmacHex(algorithm, secret, message) {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: algorithm }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return toHex(sig);
}

/* constant-time string comparison */
export function safeEqual(a, b) {
  a = String(a ?? '');
  b = String(b ?? '');
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function toHex(buf) {
  return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
}
