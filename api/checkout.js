/* GET  /api/checkout — public pricing (single source of truth: _config/settings.js)
   POST /api/checkout — create a Stripe Checkout session (USD) or Paystack transaction (NGN)
                        for a scanned case, and return the hosted payment URL */

import { json, fail, handle, originAllowed, readJson, requireEnv, HttpError } from './_lib/http.js';
import { dbUpdate, enc } from './_lib/supabase.js';
import { caseWithToken } from './_lib/cases.js';
import { randomToken } from './_lib/crypto.js';
import { SETTINGS, publicPricing, paymentOptions, siteUrl } from './_config/settings.js';

/* when SETTINGS.PAYMENTS_ENABLED is false no prices are published and checkout is refused */
export const GET = handle(async () => json(
  SETTINGS.PAYMENTS_ENABLED ? { payments_enabled: true, pricing: publicPricing() } : { payments_enabled: false }
));

export const POST = handle(async (req) => {
  if (!originAllowed(req)) return fail('Forbidden', 403);
  if (!SETTINGS.PAYMENTS_ENABLED) {
    return json({ error: 'Online payment is not offered. Please ask to speak to an investigator instead.', code: 'payments_disabled' }, 403);
  }
  requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY');

  const body = await readJson(req);
  if (!body) return fail('Invalid request.');
  const { case_id, token, provider } = body;
  if (!['stripe', 'paystack'].includes(provider)) return fail('Choose a payment method.');

  /* refuse an unconfigured provider up front with a clear message, before touching the case */
  const available = paymentOptions();
  if (!available[provider]) {
    console.error(`Checkout requested ${provider} but its secret key is not set`);
    const msg = provider === 'stripe'
      ? (available.paystack
          ? 'Card payment in USD is not available yet. Please choose Naira (Paystack).'
          : 'Card payment is not available yet. Please contact admin@cheattrace.com.')
      : (available.stripe
          ? 'Naira payment is not available yet. Please choose Card (USD).'
          : 'Naira payment is not available yet. Please contact admin@cheattrace.com.');
    return json({ error: msg, code: 'provider_unavailable', payments: available }, 503);
  }

  const row = await caseWithToken(case_id, token, 'client_token_hash', 'id,status,client_email');
  if (row.status !== 'scanned_unpaid') return json({ already_paid: true });

  /* send the client back to the same site they started on (prod, preview or local) */
  const base = req.headers.get('origin') || siteUrl();
  const returnUrl = `${base}/profile-check.html?case=${enc(row.id)}&paid=1`;
  const cancelUrl = `${base}/profile-check.html?case=${enc(row.id)}&cancelled=1`;

  const { url, ref } = provider === 'stripe'
    ? await stripeSession(row, returnUrl, cancelUrl)
    : await paystackTransaction(row, returnUrl);

  await dbUpdate('profile_check_cases', `id=eq.${enc(row.id)}`, {
    payment_provider: provider,
    payment_ref: ref
  });

  return json({ url });
});

async function stripeSession(row, successUrl, cancelUrl) {
  requireEnv('STRIPE_SECRET_KEY');
  const params = new URLSearchParams({
    'mode': 'payment',
    'success_url': successUrl,
    'cancel_url': cancelUrl,
    'client_reference_id': row.id,
    'customer_email': row.client_email,
    'metadata[case_id]': row.id,
    'payment_intent_data[metadata][case_id]': row.id,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(SETTINGS.priceUsdCents),
    'line_items[0][price_data][product_data][name]': SETTINGS.productName,
    'line_items[0][price_data][product_data][description]': `Case ${row.id}`
  });
  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': `${row.id}-${randomToken(8)}`
    },
    body: params
  });
  const data = await res.json();
  if (!res.ok || !data.url) {
    console.error('Stripe error:', res.status, JSON.stringify(data).slice(0, 500));
    throw new HttpError('Card payment is unavailable right now. Please try again.', 502);
  }
  return { url: data.url, ref: data.id };
}

async function paystackTransaction(row, callbackUrl) {
  requireEnv('PAYSTACK_SECRET_KEY');
  const reference = `${row.id}-${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x')}`;
  const res = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      email: row.client_email,
      amount: SETTINGS.priceNgnKobo,
      currency: 'NGN',
      reference,
      callback_url: callbackUrl,
      metadata: { case_id: row.id }
    })
  });
  const data = await res.json();
  if (!res.ok || !data.status || !data.data?.authorization_url) {
    console.error('Paystack error:', res.status, JSON.stringify(data).slice(0, 500));
    throw new HttpError('Naira payment is unavailable right now. Please try again.', 502);
  }
  return { url: data.data.authorization_url, ref: reference };
}
