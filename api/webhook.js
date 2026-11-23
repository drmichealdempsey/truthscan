/* POST /api/webhook — payment webhooks for BOTH providers.
   Stripe   → verified with the Stripe-Signature header (STRIPE_WEBHOOK_SECRET)
   Paystack → verified with the x-paystack-signature header (PAYSTACK_SECRET_KEY)
   On a verified, correct-amount payment the case moves scanned_unpaid → paid. */

import { json, fail, handle } from './_lib/http.js';
import { hmacHex, safeEqual } from './_lib/crypto.js';
import { dbUpdate, enc } from './_lib/supabase.js';
import { validCaseId } from './_lib/cases.js';
import { sendEmail, paidEmail, adminPaidEmail } from './_lib/email.js';
import { SETTINGS } from './_config/settings.js';

const STRIPE_TOLERANCE_SECONDS = 300;

export const POST = handle(async (req) => {
  const raw = await req.text(); /* raw body is required for signature checks */

  if (req.headers.get('stripe-signature')) return stripe(req, raw);
  if (req.headers.get('x-paystack-signature')) return paystack(req, raw);
  return fail('Unknown webhook source', 400);
});

async function stripe(req, raw) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return fail('Not configured', 503);

  /* header looks like: t=1700000000,v1=abc...,v1=def... */
  let t = null;
  const sigs = [];
  for (const part of req.headers.get('stripe-signature').split(',')) {
    const [k, v] = part.trim().split('=');
    if (k === 't') t = v;
    if (k === 'v1' && v) sigs.push(v);
  }
  if (!t || !sigs.length) return fail('Bad signature', 400);
  if (Math.abs(Date.now() / 1000 - Number(t)) > STRIPE_TOLERANCE_SECONDS) return fail('Stale signature', 400);

  const expected = await hmacHex('SHA-256', secret, `${t}.${raw}`);
  if (!sigs.some(s => safeEqual(s, expected))) return fail('Bad signature', 400);

  const event = JSON.parse(raw);
  const types = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'];
  if (!types.includes(event.type)) return json({ received: true, ignored: event.type });

  const s = event.data.object;
  const caseId = s.metadata?.case_id || s.client_reference_id;
  if (s.payment_status !== 'paid') return json({ received: true, pending: true });
  if (s.currency !== 'usd' || s.amount_total !== SETTINGS.priceUsdCents) {
    console.error('Stripe amount mismatch for', caseId, s.amount_total, s.currency);
    return json({ received: true, amount_mismatch: true });
  }
  await markPaid(caseId, 'stripe', s.id, s.amount_total, 'usd');
  return json({ received: true });
}

async function paystack(req, raw) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return fail('Not configured', 503);

  const expected = await hmacHex('SHA-512', secret, raw);
  if (!safeEqual(req.headers.get('x-paystack-signature'), expected)) return fail('Bad signature', 400);

  const event = JSON.parse(raw);
  if (event.event !== 'charge.success') return json({ received: true, ignored: event.event });

  const d = event.data;
  const caseId = d.metadata?.case_id || String(d.reference || '').slice(0, 11);
  if (d.status !== 'success') return json({ received: true, pending: true });
  if (d.currency !== 'NGN' || d.amount !== SETTINGS.priceNgnKobo) {
    console.error('Paystack amount mismatch for', caseId, d.amount, d.currency);
    return json({ received: true, amount_mismatch: true });
  }
  await markPaid(caseId, 'paystack', d.reference, d.amount, 'ngn');
  return json({ received: true });
}

/* idempotent: only the first webhook for a case flips the status and sends email */
async function markPaid(caseId, provider, ref, amount, currency) {
  if (!validCaseId(caseId)) {
    console.error('Webhook with invalid case id:', caseId);
    return;
  }
  const rows = await dbUpdate(
    'profile_check_cases',
    `id=eq.${enc(caseId)}&status=eq.scanned_unpaid`,
    {
      status: 'paid',
      paid_at: new Date().toISOString(),
      payment_provider: provider,
      payment_ref: ref,
      amount,
      currency
    }
  );
  if (!rows.length) {
    console.warn(`Webhook for ${caseId} ignored — already paid or not found (${provider} ${ref})`);
    return;
  }
  const row = rows[0];
  await sendEmail({ to: row.client_email, ...paidEmail(caseId) });
  if (process.env.ADMIN_NOTIFY_EMAIL) {
    await sendEmail({ to: process.env.ADMIN_NOTIFY_EMAIL, ...adminPaidEmail(caseId) });
  }
}
