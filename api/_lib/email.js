/* transactional email via Resend (https://resend.com) */

import { escapeHtml } from './http.js';
import { SETTINGS, siteUrl } from '../_config/settings.js';

export async function sendEmail({ to, subject, html, text }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.warn('RESEND_API_KEY not set — email skipped:', subject);
    return { skipped: true };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || 'CheatTrace <reports@cheattrace.com>',
      to: [to],
      reply_to: process.env.EMAIL_REPLY_TO || 'admin@cheattrace.com',
      subject,
      html,
      text
    })
  });
  if (!res.ok) {
    console.error('Resend error:', res.status, await res.text().catch(() => ''));
    return { ok: false };
  }
  return { ok: true };
}

function layout(title, bodyHtml) {
  return `<!DOCTYPE html><html><body style="margin:0;background:#070A09;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#E2EDE4;">
  <div style="max-width:560px;margin:0 auto;background:#0B100D;border:1px solid rgba(0,230,118,0.18);padding:32px;">
    <div style="font-family:'Courier New',monospace;font-weight:bold;color:#00E676;font-size:16px;margin-bottom:24px;">[CT] CheatTrace</div>
    <h1 style="font-family:'Courier New',monospace;font-size:19px;color:#E2EDE4;margin:0 0 16px;">${title}</h1>
    ${bodyHtml}
    <p style="font-size:12px;color:#6B8F72;border-top:1px solid rgba(0,230,118,0.12);padding-top:16px;margin-top:28px;line-height:1.6;">
      Profile Check uses only publicly available information. Matches are possible matches from public sources and may not be the same person. Confirm before acting.<br>
      Questions? Reply to this email or write to admin@cheattrace.com.
    </p>
  </div></body></html>`;
}

const p = 'style="font-size:15px;line-height:1.65;color:#C8DCC9;margin:0 0 14px;"';

export function paidEmail(caseId) {
  const html = layout('Payment received — your Profile Check is in progress', `
    <p ${p}>Thank you. Your payment has been confirmed and your case is now with an investigator for the manual deep check.</p>
    <p ${p}>Case ID: <strong style="font-family:'Courier New',monospace;color:#00E676;">${escapeHtml(caseId)}</strong></p>
    <p ${p}>You will receive a private link to your report by email ${escapeHtml(SETTINGS.deliveryTime)}. Keep this case ID in case you need to contact us.</p>`);
  const text = `Payment received. Case ID: ${caseId}. Your report link will arrive by email ${SETTINGS.deliveryTime}.`;
  return { subject: `Profile Check ${caseId} — payment confirmed`, html, text };
}

export function leadEmail(caseId) {
  const html = layout('We have your request', `
    <p ${p}>Thank you. An investigator will contact you ${escapeHtml(SETTINGS.leadResponseTime)} about your Profile Check.</p>
    <p ${p}>Case ID: <strong style="font-family:'Courier New',monospace;color:#00E676;">${escapeHtml(caseId)}</strong></p>
    <p ${p}>Keep this case ID in case you need to contact us.</p>`);
  const text = `Thank you. An investigator will contact you ${SETTINGS.leadResponseTime}. Case ID: ${caseId}.`;
  return { subject: `Profile Check ${caseId}: we have your request`, html, text };
}

export function reportEmail(caseId, link) {
  const html = layout('Your Profile Check report is ready', `
    <p ${p}>Your investigator has completed the manual deep check for case <strong style="font-family:'Courier New',monospace;color:#00E676;">${escapeHtml(caseId)}</strong>.</p>
    <p style="margin:24px 0;"><a href="${escapeHtml(link)}" style="background:#00E676;color:#070A09;text-decoration:none;font-family:'Courier New',monospace;font-weight:bold;padding:13px 22px;display:inline-block;">View your private report →</a></p>
    <p ${p}>This link is private to you. Please don't forward it.</p>`);
  const text = `Your Profile Check report for case ${caseId} is ready: ${link}`;
  return { subject: `Profile Check ${caseId} — your report is ready`, html, text };
}

export function adminPaidEmail(caseId) {
  const html = layout('New paid Profile Check', `
    <p ${p}>Case <strong style="font-family:'Courier New',monospace;color:#00E676;">${escapeHtml(caseId)}</strong> has been paid and is waiting for the manual deep check.</p>
    <p ${p}><a href="${siteUrl()}/admin.html" style="color:#00E676;">Open the admin panel</a></p>`);
  return { subject: `[Admin] Paid Profile Check ${caseId}`, html, text: `Case ${caseId} paid.` };
}
