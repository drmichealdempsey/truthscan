/* OpenAI Chat Completions, shared by /api/chat (VERA) and /api/health.
   Never logs or returns the API key. */

export const CHAT_MODEL = 'gpt-4o-mini';

/* plain-English fixes for the errors OpenAI actually returns */
const BILLING_CODES = ['insufficient_quota', 'credit_balance_exhausted', 'billing_hard_limit_reached', 'billing_not_active'];

export function openaiFix(status, code, type, message = '') {
  const c = code || type || '';
  if (status === 401 || c === 'invalid_api_key') return 'OPENAI_API_KEY is wrong or was revoked. Create a new secret key at https://platform.openai.com/api-keys, paste it into Vercel > Settings > Environment Variables > OPENAI_API_KEY (Production), then redeploy.';
  if (BILLING_CODES.includes(code) || BILLING_CODES.includes(type) || (status === 429 && /credit|billing|quota/i.test(message))) return 'The OpenAI account has no credits or hit its spending limit. Add credits at https://platform.openai.com/settings/organization/billing (and check Limits > monthly budget). No code or key change needed; it works again within a few minutes of adding credit.';
  if (status === 429) return 'OpenAI is rate limiting this key. Wait a minute; if it keeps happening, raise the rate limits for the project in the OpenAI dashboard.';
  if (status === 404 || c === 'model_not_found') return `The key's project has no access to ${CHAT_MODEL}. In the OpenAI dashboard, allow this model for the project (Settings > Project > Limits / Model access).`;
  if (status === 403) return 'OpenAI refused the request (project restrictions, unsupported country or organization verification). Check the project settings in the OpenAI dashboard.';
  if (status >= 500) return 'OpenAI is having problems. Check https://status.openai.com and try again later.';
  return null;
}

/* Will retrying the same request soon plausibly work? False for account/config
   problems (no credits, missing or bad key, no model access) that need a human fix;
   true for rate limits, OpenAI outages, timeouts and network errors. */
export function openaiRetryable({ status, code, type, message = '' }) {
  if (code === 'openai_key_missing') return false;
  if (BILLING_CODES.includes(code) || BILLING_CODES.includes(type) || (status === 429 && /credit|billing|quota/i.test(message))) return false;
  if (status === 401 || status === 403 || status === 404) return false;
  return true;
}

/* returns { ok, status, data } or { ok: false, status, code, type, message } */
export async function chatCompletion(messages, { maxTokens = 300, temperature = 0.7, timeoutMs = 25000, tag = 'chat' } = {}) {
  const key = (process.env.OPENAI_API_KEY || '').trim();
  if (!key) {
    console.error(`[${tag}] OPENAI_API_KEY is not set`);
    return { ok: false, status: null, code: 'openai_key_missing', type: null, message: 'OPENAI_API_KEY is not set' };
  }
  let res;
  try {
    res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
      body: JSON.stringify({ model: CHAT_MODEL, max_tokens: maxTokens, temperature, messages }),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    const message = err.name === 'TimeoutError' ? `no response from OpenAI within ${timeoutMs / 1000}s` : err.message;
    console.error(`[${tag}] OpenAI request failed: ${message}`);
    return { ok: false, status: null, code: 'network_error', type: null, message };
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok) {
    const e = data?.error || {};
    const message = String(e.message || text || 'unknown error').slice(0, 400);
    console.error(`[${tag}] OpenAI error: HTTP ${res.status} ${e.code || e.type || ''}: ${message}`);
    return { ok: false, status: res.status, code: e.code || null, type: e.type || null, message };
  }
  if (!data?.choices?.[0]?.message) {
    console.error(`[${tag}] OpenAI returned an unexpected response:`, text.slice(0, 300));
    return { ok: false, status: res.status, code: 'bad_response', type: null, message: 'unexpected response shape' };
  }
  return { ok: true, status: res.status, data };
}
