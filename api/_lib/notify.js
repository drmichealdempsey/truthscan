/* Profile Check request notification to the investigator team through Formspree
   (the same form the homepage contact form posts to), so requests arrive by email
   like any other enquiry. One email per request. Needs no API key.
   Form = formspreeFormId() in _config/settings.js: the FORMSPREE_FORM_ID env var,
   or the default form ID set there. */

import { formspreeFormId, siteUrl } from '../_config/settings.js';
import { webSummary } from './websearch.js';

const METHOD_LABELS = { email: 'Email', text: 'Text message' };

/* same rules as the browser (site-config.js) and api/request.js */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function cleanEmail(raw) {
  return String(raw ?? '').trim().replace(/^mailto:/i, '').replace(/[\s;,"'`<>]/g, '');
}

function personSearched(s = {}) {
  return [s.first_name, s.age && `age ${s.age}`, [s.city, s.region, s.country].filter(Boolean).join(', ')].filter(Boolean).join(', ');
}

export function webSearchLine(web) {
  const w = webSummary(web);
  if (w.status === 'ok') return `Relevant web results: ${w.results} (${w.stored} stored for review)`;
  if (w.status === 'skipped') return 'Web search: not run (not set up)';
  return `Web search: not run (${(w.reason || 'error').replace(/_/g, ' ')})`;
}

export function leadFields(row, lead) {
  return {
    formId: formspreeFormId(),
    body: {
      _subject: `New Profile Check request ${row.id} (${METHOD_LABELS[lead.contact_method] || lead.contact_method})`,
      /* Formspree uses "email" as the reply-to and rejects the whole submission
         (no notification) if it isn't valid, so it is only sent when it is */
      ...(EMAIL_RE.test(lead.email || '') ? { email: lead.email } : {}),
      source: 'Profile Check request',
      case_id: row.id,
      client_name: lead.name,
      client_email: lead.email,
      client_phone: lead.phone || '(not given)',
      preferred_contact: METHOD_LABELS[lead.contact_method] || lead.contact_method,
      message: lead.message || '(none)',
      person_searched: personSearched(row.subject),
      web_search: webSearchLine(row.scan?.web),
      admin_link: `${siteUrl()}/admin.html?case=${encodeURIComponent(row.id)}`
    }
  };
}

export async function notifyLead(row, lead) {
  return post(leadFields(row, lead));
}

/* returns { ok, status, error, formId }. Never throws, never logs secrets
   (the form ID is public: it's in the homepage HTML). */
export async function post({ formId, body }) {
  const url = `https://formspree.io/f/${encodeURIComponent(formId)}`;
  try {
    const res = await fetch(url, {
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
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      console.error(`Formspree ${body.source || ''} to form ${formId} failed: HTTP ${res.status}`, text.slice(0, 500));
      return { ok: false, status: res.status, error: formspreeError(text), formId };
    }
    console.log(`Formspree ${body.source || ''} sent to form ${formId} (case ${body.case_id || '-'})`);
    return { ok: true, status: res.status, error: null, formId };
  } catch (err) {
    console.error(`Formspree ${body.source || ''} to form ${formId} failed:`, err.message);
    return { ok: false, status: null, error: err.name === 'TimeoutError' ? 'timed out after 10s' : err.message, formId };
  }
}

/* Formspree errors look like {"error":"...","errors":[{"code":"...","message":"..."}]} */
function formspreeError(text) {
  try {
    const j = JSON.parse(text);
    const parts = [j.error, ...(j.errors || []).map(e => [e.code, e.message].filter(Boolean).join(': '))].filter(Boolean);
    if (parts.length) return parts.join(' | ').slice(0, 300);
  } catch {}
  return (text || '(empty response)').replace(/\s+/g, ' ').slice(0, 300);
}
