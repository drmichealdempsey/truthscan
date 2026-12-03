/* POST /api/request — a Profile Check request.
   The visitor gives the first name, age and location of the person they want checked,
   plus their own contact details. We optionally run a public web search (only if
   BRAVE_SEARCH_API_KEY is set), save the case as a "lead", and send ONE Formspree
   email to the investigator team. The visitor never sees search results.

   Body: { first_name, age, city, region?, country,
           name, email, phone?, contact_method: email|text, message?,
           consent: { adult: true, terms: true } } */

import { json, fail, handle, originAllowed, clientIp, readJson, HttpError } from './_lib/http.js';
import { newCaseId, randomToken, sha256Hex } from './_lib/crypto.js';
import { dbInsert, dbUpdate, enc } from './_lib/supabase.js';
import { isLimited, recordHit } from './_lib/ratelimit.js';
import { webSearch, webSummary } from './_lib/websearch.js';
import { notifyLead, EMAIL_RE, cleanEmail } from './_lib/notify.js';
import { sendEmail, leadEmail } from './_lib/email.js';
import { SETTINGS } from './_config/settings.js';

const SAVE_FAILED = 'We could not save your request, please try again or email admin@cheattrace.com';

export const POST = handle(async (req) => {
  if (!originAllowed(req)) return fail('Forbidden', 403);
  const missing = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].filter(n => !process.env[n]);
  if (missing.length) {
    console.error('[request] not saved: missing environment variables:', missing.join(', '));
    return fail(SAVE_FAILED, 503);
  }

  const body = await readJson(req);
  if (!body) return fail('Invalid request.');
  const input = validate(body);

  /* rate limit: max N requests per IP per hour */
  const ip = clientIp(req);
  let limited;
  try {
    limited = await isLimited('request', ip, SETTINGS.requestsPerHourPerIp);
    if (!limited) await recordHit('request', ip);
  } catch (err) {
    console.error('[request] database unavailable:', err.supabase ? JSON.stringify(err.supabase) : (err.stack || err.message));
    return fail(SAVE_FAILED, 502);
  }
  if (limited) return fail('Too many requests from your network. Please try again in an hour.', 429);

  /* optional public web search, for the investigator only */
  const web = await webSearch(input.subject);
  const now = new Date().toISOString();

  /* save as a lead (retry once on the astronomically unlikely ID collision) */
  let caseId;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      caseId = newCaseId();
      const { conflict } = await dbInsert('profile_check_cases', {
        id: caseId,
        status: 'lead',
        client_email: input.lead.email,
        client_token_hash: await sha256Hex(randomToken()),   /* not used by the request flow */
        subject: input.subject,
        scan: { web, searched_at: now },
        preview: { web: webSummary(web) },
        consent: { ...input.consent, at: now },
        lead: { ...input.lead, notified: false },
        lead_at: now
      });
      if (!conflict) break;
      if (attempt === 1) throw new Error('case ID collided twice');
    }
  } catch (err) {
    console.error('[request] NOT SAVED:', err.supabase ? JSON.stringify(err.supabase) : (err.stack || err.message));
    throw new HttpError(SAVE_FAILED, 502);
  }

  /* one email to the investigator team. A failure never loses the request. */
  const sent = await notifyLead({ id: caseId, subject: input.subject, scan: { web } }, input.lead);
  if (sent.ok) {
    try {
      await dbUpdate('profile_check_cases', `id=eq.${enc(caseId)}`, { lead: { ...input.lead, notified: true } });
    } catch (err) {
      console.error('[request] could not record notified=true:', err.message);
    }
  }

  /* client confirmation is optional: sendEmail skips cleanly without RESEND_API_KEY */
  await sendEmail({ to: input.lead.email, ...leadEmail(caseId) });

  return json({ ok: true, case_id: caseId });
});

/* ── validation ── */

const NAME_RE   = /^[\p{L}][\p{L}' .-]{0,39}$/u;
const CLIENT_RE = /^[\p{L}][\p{L}' .-]{0,79}$/u;
const PLACE_RE  = /^[\p{L}\p{N}][\p{L}\p{N}' .,()-]{0,59}$/u;
const PHONE_RE  = /^\+?[0-9 ()\-.]{6,24}$/;
const METHODS   = ['email', 'text'];   /* text = text message (SMS) */

function validate(b) {
  const str = (v, max = 200) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

  const first_name = str(b.first_name, 40);
  if (!NAME_RE.test(first_name)) throw new HttpError('Please enter a valid first name.');

  const age = Number(b.age);
  if (!Number.isInteger(age) || age < 18 || age > 99) {
    throw new HttpError('Profile Check is only for adults (age 18–99).');
  }

  const city = str(b.city, 60), region = str(b.region, 60), country = str(b.country, 60);
  if (!PLACE_RE.test(city)) throw new HttpError('Please enter a valid city.');
  if (region && !PLACE_RE.test(region)) throw new HttpError('Please enter a valid state or region.');
  if (!PLACE_RE.test(country)) throw new HttpError('Please enter a valid country.');

  const name = str(b.name, 80);
  if (!CLIENT_RE.test(name)) throw new HttpError('Please enter your name.');
  const email = cleanEmail(str(b.email, 254)).toLowerCase();   /* strip stray ; , spaces, quotes */
  if (!EMAIL_RE.test(email)) throw new HttpError('Please enter a valid email address.');
  const phone = str(b.phone, 24);
  if (phone && !PHONE_RE.test(phone)) throw new HttpError('Please enter a valid phone number, with country code.');
  const contact_method = b.contact_method ?? 'email';
  if (!METHODS.includes(contact_method)) throw new HttpError('Please choose email or text message.');
  if (contact_method === 'text' && !phone) throw new HttpError('Please add your phone number so we can text you.');
  const message = typeof b.message === 'string' ? b.message.trim().slice(0, 1000) : '';

  if (b.consent?.adult !== true || b.consent?.terms !== true) {
    throw new HttpError('Please confirm you are 18 or older and agree to the Terms.');
  }

  return {
    subject: { first_name, age, city, region, country },
    lead: { name, email, phone, contact_method, message },
    consent: { adult: true, terms: true }
  };
}
