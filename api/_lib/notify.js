/* Notifications to the owner through Formspree, so they arrive by email like any
   other enquiry. Needs no API key.
   - Scan notification: every completed scan. Form = FORMSPREE_SCAN_FORM_ID, or the
     default form in _config/settings.js (xkolgbbg) if that env var is not set.
   - Lead notification: when the client asks to be contacted. Form = FORMSPREE_FORM_ID,
     or the same default form.
   The photo is never sent, only whether one was uploaded. */

import { SETTINGS, siteUrl } from '../_config/settings.js';

const METHOD_LABELS = { email: 'Email', text: 'Text message' };

export function previewSummary(preview = {}) {
  const u = preview.usernames || {}, im = preview.image || {}, w = preview.web || {};
  const part = (label, s, n) => s === 'ok' ? `${label}: ${n ?? 0}` : `${label}: not run (${s || 'skipped'})`;
  return [
    part('Username matches', u.status, u.found) + (u.status === 'ok' ? ` on ${u.platforms_with_hits ?? 0} platforms` : ''),
    part('Image matches', im.status, im.matches),
    part('Relevant web results', w.status, w.results)
  ].join(' · ');
}

function personSearched(s = {}) {
  return [s.first_name, s.age && `age ${s.age}`, [s.city, s.region, s.country].filter(Boolean).join(', ')].filter(Boolean).join(', ');
}

function adminLink(id) {
  return `${siteUrl()}/admin.html?case=${encodeURIComponent(id)}`;
}

/* usernames as the client entered them, e.g. "instagram: @jane_88 · tiktok: @jane_88" */
function usernamesEntered(s = {}) {
  const known = Object.entries(s.known_usernames || {}).filter(([, v]) => v);
  if (known.length) return known.map(([k, v]) => `${k}: @${v}`).join(' · ');
  return (s.usernames || []).join(', ') || '(none)';
}

function checkLine(p = {}, label, count, extra = '') {
  if (p.status === 'ok') return `${label}: ${count ?? 0}${extra}`;
  if (p.status === 'skipped') return `${label}: skipped (${p.reason === 'not_configured' ? 'not set up' : (p.reason || 'nothing entered').replace(/_/g, ' ')})`;
  return `${label}: not run (${(p.reason || p.status || 'error').replace(/_/g, ' ')})`;
}

export function scanFields(row) {
  const s = row.subject || {};
  const p = row.preview || {};
  const u = p.usernames || {}, im = p.image || {}, w = p.web || {};
  return {
    formId: process.env.FORMSPREE_SCAN_FORM_ID || SETTINGS.formspreeFormId,
    body: {
      _subject: `New Profile Check scan: ${row.id}`,
      source: 'Profile Check scan',
      case_id: row.id,
      client_email: row.client_email,
      person_searched: personSearched(s),
      usernames_entered: usernamesEntered(s),
      photo_uploaded: row.photo_path ? 'yes' : 'no',
      username_check: checkLine(u, 'Username matches', u.found,
        u.status === 'ok' ? ` on ${u.platforms_with_hits ?? 0} platforms (${(u.platforms_checked ?? 0) - (u.platforms_unverifiable ?? 0)} checked automatically, ${u.platforms_manual ?? 0} need a manual check)` : ''),
      image_search: checkLine(im, 'Image matches', im.matches),
      web_search: checkLine(w, 'Relevant web results', w.results),
      admin_link: adminLink(row.id)
    }
  };
}

export function leadFields(row, lead) {
  const s = row.subject || {};
  const formId = process.env.FORMSPREE_FORM_ID || SETTINGS.formspreeFormId;
  return {
    formId,
    body: {
      _subject: `New Profile Check lead ${row.id} (${METHOD_LABELS[lead.contact_method] || lead.contact_method})`,
      email: lead.email,                        /* Formspree uses this as the reply-to */
      source: 'Profile Check lead',
      case_id: row.id,
      client_name: lead.name,
      client_email: lead.email,
      client_phone: lead.phone || '(not given)',
      preferred_contact: METHOD_LABELS[lead.contact_method] || lead.contact_method,
      message: lead.message || '(none)',
      person_searched: personSearched(s),
      usernames_searched: (s.usernames || []).join(', ') || '(none)',
      preview_counts: previewSummary(row.preview),
      admin_link: adminLink(row.id)
    }
  };
}

export async function notifyScan(row) {
  return post(scanFields(row));
}

export async function notifyLead(row, lead) {
  return post(leadFields(row, lead));
}

async function post({ formId, body }) {
  try {
    const res = await fetch(`https://formspree.io/f/${encodeURIComponent(formId)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Origin': siteUrl(),
        'Referer': `${siteUrl()}/profile-check.html`
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000)
    });
    if (!res.ok) {
      console.error('Formspree error:', res.status, (await res.text().catch(() => '')).slice(0, 500));
      return { ok: false };
    }
    return { ok: true };
  } catch (err) {
    console.error('Formspree request failed:', err);
    return { ok: false };
  }
}
