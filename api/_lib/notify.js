/* Lead notifications to the owner through Formspree (the same form the homepage
   contact form posts to), so leads arrive by email like any other enquiry.
   Needs no API key. The form ID lives in _config/settings.js and can be
   overridden with the FORMSPREE_FORM_ID env var. */

import { SETTINGS, siteUrl } from '../_config/settings.js';

const METHOD_LABELS = { email: 'Email', phone: 'Phone call', whatsapp: 'WhatsApp' };

export function previewSummary(preview = {}) {
  const u = preview.usernames || {}, im = preview.image || {}, w = preview.web || {};
  const part = (label, s, n) => s === 'ok' ? `${label}: ${n ?? 0}` : `${label}: not run (${s || 'skipped'})`;
  return [
    part('Username matches', u.status, u.found) + (u.status === 'ok' ? ` on ${u.platforms_with_hits ?? 0} platforms` : ''),
    part('Image matches', im.status, im.matches),
    part('Relevant web results', w.status, w.results)
  ].join(' · ');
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
      person_searched: [s.first_name, s.age && `age ${s.age}`, [s.city, s.region, s.country].filter(Boolean).join(', ')].filter(Boolean).join(', '),
      usernames_searched: (s.usernames || []).join(', ') || '(none)',
      preview_counts: previewSummary(row.preview),
      admin_link: `${siteUrl()}/admin.html?case=${encodeURIComponent(row.id)}`
    }
  };
}

export async function notifyLead(row, lead) {
  const { formId, body } = leadFields(row, lead);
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
