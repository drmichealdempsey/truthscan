/* POST /api/chat: VERA, the chat assistant on the homepage.
   Body: { messages: [{ role: 'system' | 'user' | 'assistant', content: string }, ...] }
   Returns OpenAI's Chat Completions response ({ choices: [...] }) on success.

   On failure the browser gets a short, safe error ({ error, code }). The real OpenAI
   status and message are logged server-side (Vercel > Logs, search "[chat]") and shown
   by the admin health check. The API key is never logged or returned. */

import { json, fail, handle, originAllowed, readJson } from './_lib/http.js';
import { chatCompletion, openaiRetryable } from './_lib/openai.js';

const ROLES = ['system', 'user', 'assistant'];
const MAX_MESSAGES = 60;
const MAX_CHARS = 40000;   /* whole conversation, including VERA's ~8k-character prompt */

export const POST = handle(async (req) => {
  if (!originAllowed(req)) return fail('Forbidden', 403);

  const body = await readJson(req);
  const messages = body?.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > MAX_MESSAGES) return fail('Missing messages');
  let chars = 0;
  for (const m of messages) {
    if (!m || !ROLES.includes(m.role) || typeof m.content !== 'string') return fail('Invalid message');
    chars += m.content.length;
  }
  if (chars > MAX_CHARS) return fail('Conversation too long. Please refresh the page to start again.', 413);

  const out = await chatCompletion(messages.map(m => ({ role: m.role, content: m.content })), { tag: 'chat' });
  if (out.ok) return json(out.data);

  /* keep billing / key details out of the public response. `retry: false` tells the
     widget to stop calling us and switch to its offline fallback (text us / Profile Check). */
  const status = out.code === 'openai_key_missing' ? 503 : out.status === 429 ? 503 : 502;
  return json({ error: 'VERA is temporarily unavailable.', code: out.code || `openai_${out.status || 'error'}`, retry: openaiRetryable(out) }, status);
});
