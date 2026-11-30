/* POST /api/scan — run the instant public-data scan and return a counts-only preview.
   Details are stored server-side and only released after payment + manual review. */

import { json, fail, handle, originAllowed, clientIp, readJson, requireEnv, HttpError } from './_lib/http.js';
import { newCaseId, randomToken, sha256Hex } from './_lib/crypto.js';
import { dbInsert, dbUpdate, storageUpload, enc } from './_lib/supabase.js';
import { notifyScan } from './_lib/notify.js';
import { isLimited, recordHit } from './_lib/ratelimit.js';
import { checkUsernames, reverseImageSearch, webSearch } from './_lib/scan.js';
import { SETTINGS, publicPricing } from './_config/settings.js';

const SAVE_FAILED = 'We could not save this scan, please try again or email admin@cheattrace.com';

export const POST = handle(async (req) => {
  if (!originAllowed(req)) return fail('Forbidden', 403);
  /* never run a scan that can't be saved: the visitor would get a case ID that doesn't exist */
  const missing = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].filter(n => !process.env[n]);
  if (missing.length) {
    console.error('[scan] not saved: missing environment variables:', missing.join(', '));
    return fail(SAVE_FAILED, 503);
  }

  const body = await readJson(req);
  if (!body) return fail('Invalid request.');
  const input = validate(body);

  /* rate limit: max N scans per IP per hour */
  const ip = clientIp(req);
  let limited;
  try {
    limited = await isLimited('scan', ip, SETTINGS.scansPerHourPerIp);
    if (!limited) await recordHit('scan', ip);
  } catch (err) {
    console.error('[scan] database unavailable before scanning:', err.supabase ? JSON.stringify(err.supabase) : (err.stack || err.message));
    return fail(SAVE_FAILED, 502);
  }
  if (limited) return fail('Too many scans from your network. Please try again in an hour.', 429);

  /* run the three checks in parallel */
  const [usernames, image, web] = await Promise.all([
    checkUsernames(input.subject.usernames),
    reverseImageSearch(input.photo),
    webSearch(input.subject)
  ]);

  const preview = buildPreview(usernames, image, web);
  const token = randomToken();

  /* save the case (retry once on the astronomically unlikely ID collision).
     Any failure here is logged with Supabase's real error and the visitor is told
     the scan was NOT saved; a case ID is only returned once the row exists. */
  let caseId, photoPath = null;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      caseId = newCaseId();
      if (input.photo) {
        photoPath = `${caseId}/subject${input.photo.ext}`;
        await storageUpload(SETTINGS.photoBucket, photoPath, input.photo.bytes, input.photo.mime);
      }
      const { conflict } = await dbInsert('profile_check_cases', {
        id: caseId,
        status: 'scanned_unpaid',
        client_email: input.email,
        client_token_hash: await sha256Hex(token),
        subject: input.subject,
        photo_path: photoPath,
        scan: { usernames, image, web, scanned_at: new Date().toISOString() },
        preview,
        consent: { ...input.consent, at: new Date().toISOString() }
      });
      if (!conflict) break;
      if (attempt === 1) throw new Error('case ID collided twice');
    }
  } catch (err) {
    console.error('[scan] NOT SAVED:', err.supabase ? JSON.stringify(err.supabase) : (err.stack || err.message));
    throw new HttpError(SAVE_FAILED, 502);
  }

  /* tell the investigator team (Formspree). Never allowed to break the scan:
     notifyScan never throws, and recording the result is best effort. */
  const sent = await notifyScan({ id: caseId, client_email: input.email, subject: input.subject, photo_path: photoPath, preview });
  try {
    await dbUpdate('profile_check_cases', `id=eq.${enc(caseId)}`, { scan_notified: sent.ok });
  } catch (err) {
    console.error('Could not record scan_notified (has the latest profile-check.sql been run?):', err.message);
  }

  return json({
    case_id: caseId, token, preview,
    payments_enabled: SETTINGS.PAYMENTS_ENABLED,
    ...(SETTINGS.PAYMENTS_ENABLED ? { pricing: publicPricing() } : {})
  });
});

/* counts only — no platform names, URLs or snippets before payment */
function buildPreview(usernames, image, web) {
  return {
    usernames: {
      status: usernames.status,
      reason: usernames.reason || null,
      found: usernames.summary.found,
      platforms_with_hits: usernames.summary.platforms_with_hits,
      platforms_checked: usernames.summary.platforms_checked,
      platforms_unverifiable: usernames.summary.platforms_unverifiable,
      platforms_manual: usernames.summary.platforms_manual
    },
    image: {
      status: image.status,
      reason: image.reason || null,
      matches: image.matches.length
    },
    web: {
      status: web.status,
      reason: web.reason || null,
      results: web.results.filter(r => r.relevant).length
    }
  };
}

/* ─────────────────────────────────────────────
   VALIDATION
───────────────────────────────────────────── */

const NAME_RE  = /^[\p{L}][\p{L}' .-]{0,39}$/u;
const PLACE_RE = /^[\p{L}\p{N}][\p{L}\p{N}' .,()-]{0,59}$/u;
const USER_RE  = /^[A-Za-z0-9._-]{1,40}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_FIELDS = ['instagram', 'tiktok', 'snapchat', 'x'];

function validate(b) {
  const str = v => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

  const first_name = str(b.first_name);
  if (!NAME_RE.test(first_name)) throw new HttpError('Please enter a valid first name.');

  const age = Number(b.age);
  if (!Number.isInteger(age) || age < 18 || age > 99) {
    throw new HttpError('Profile Check only searches for adults (age 18–99).');
  }

  const city = str(b.city), region = str(b.region), country = str(b.country);
  if (!PLACE_RE.test(city)) throw new HttpError('Please enter a valid city.');
  if (region && !PLACE_RE.test(region)) throw new HttpError('Please enter a valid state or region.');
  if (!PLACE_RE.test(country)) throw new HttpError('Please enter a valid country.');

  const known = {};
  const usernames = [];
  const given = b.usernames && typeof b.usernames === 'object' ? b.usernames : {};
  for (const field of USERNAME_FIELDS) {
    const u = str(given[field]).replace(/^@+/, '');
    if (!u) continue;
    if (!USER_RE.test(u)) throw new HttpError(`That ${field === 'x' ? 'X' : field} username doesn't look valid.`);
    known[field] = u;
    if (!usernames.some(x => x.toLowerCase() === u.toLowerCase())) usernames.push(u);
  }
  if (usernames.length > SETTINGS.maxUsernames) usernames.length = SETTINGS.maxUsernames;

  const email = str(b.email).toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new HttpError('Please enter a valid email address.');

  if (b.consent?.adult !== true || b.consent?.terms !== true) {
    throw new HttpError('Please confirm you are 18 or older and agree to the Terms.');
  }

  return {
    subject: { first_name, age, city, region, country, usernames, known_usernames: known },
    email,
    photo: decodePhoto(b.photo),
    consent: { adult: true, terms: true }
  };
}

function decodePhoto(photo) {
  if (!photo || !photo.data) return null;
  let bytes;
  try {
    const bin = atob(String(photo.data).replace(/^data:[^,]+,/, ''));
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    throw new HttpError('The photo could not be read. Please try a different JPG or PNG.');
  }
  if (bytes.length > SETTINGS.maxPhotoBytes) throw new HttpError('Photo must be 5MB or smaller.');

  /* trust the file's magic bytes, not the declared type */
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
    return { bytes, mime: 'image/jpeg', ext: '.jpg' };
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
    return { bytes, mime: 'image/png', ext: '.png' };
  }
  throw new HttpError('Photo must be a JPG or PNG.');
}
