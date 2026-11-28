/* POST /api/lead — after the instant scan, the client asks to speak to an investigator.
   Saves their contact details on the case (status "lead"), notifies the owner through
   Formspree, and sends the client a short confirmation email if Resend is configured.

   Body: { case_id, token, name, email, phone?, contact_method: email|text, message? } */

import { json, fail, handle, originAllowed, clientIp, readJson, requireEnv, HttpError } from './_lib/http.js';
import { dbUpdate, enc } from './_lib/supabase.js';
import { caseWithToken } from './_lib/cases.js';
import { isLimited, recordHit } from './_lib/ratelimit.js';
import { notifyLead } from './_lib/notify.js';
import { sendEmail, leadEmail } from './_lib/email.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9 ()\-.]{6,24}$/;
const NAME_RE = /^[\p{L}][\p{L}' .-]{0,79}$/u;
const METHODS = ['email', 'text'];   /* text = text message (SMS) */
const LEAD_STATUSES = ['lead', 'contacted', 'closed'];

export const POST = handle(async (req) => {
  if (!originAllowed(req)) return fail('Forbidden', 403);
  requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY');

  const ip = clientIp(req);
  if (await isLimited('lead', ip, 10)) return fail('Too many requests. Please try again later.', 429);

  const body = await readJson(req);
  if (!body) return fail('Invalid request.');
  const lead = validate(body);

  const row = await caseWithToken(body.case_id, body.token, 'client_token_hash', 'id,status,subject,preview');
  if (LEAD_STATUSES.includes(row.status)) return json({ ok: true, already: true });
  if (row.status !== 'scanned_unpaid') return fail('This case is already with an investigator.', 409);

  await recordHit('lead', ip);

  /* save first, so a notification failure can never lose the lead */
  const updated = await dbUpdate('profile_check_cases', `id=eq.${enc(row.id)}&status=eq.scanned_unpaid`, {
    status: 'lead',
    lead_at: new Date().toISOString(),
    client_email: lead.email,
    lead: { ...lead, notified: false }
  });
  if (Array.isArray(updated) && !updated.length) return json({ ok: true, already: true });

  const sent = await notifyLead(row, lead);
  if (sent.ok) {
    await dbUpdate('profile_check_cases', `id=eq.${enc(row.id)}`, { lead: { ...lead, notified: true } });
  }

  /* client confirmation is optional: sendEmail skips cleanly without RESEND_API_KEY */
  await sendEmail({ to: lead.email, ...leadEmail(row.id) });

  return json({ ok: true });
});

function validate(b) {
  const str = (v, max) => (typeof v === 'string' ? v.trim().replace(/[ \t]+/g, ' ').slice(0, max) : '');
  const name = str(b.name, 80);
  if (!NAME_RE.test(name)) throw new HttpError('Please enter your name.');
  const email = str(b.email, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError('Please enter a valid email address.');
  const phone = str(b.phone, 24);
  if (phone && !PHONE_RE.test(phone)) throw new HttpError('Please enter a valid phone number, with country code.');
  const contact_method = b.contact_method ?? 'email';
  if (!METHODS.includes(contact_method)) throw new HttpError('Please choose email or text message.');
  if (contact_method === 'text' && !phone) throw new HttpError('Please add your phone number so we can text you.');
  const message = typeof b.message === 'string' ? b.message.trim().slice(0, 1000) : '';
  return { name, email, phone, contact_method, message };
}
