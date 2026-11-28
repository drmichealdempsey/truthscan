/* GET /api/status                          -> { payments_enabled, payments: { stripe, paystack } }
                                              whether online payment is switched on
                                              (SETTINGS.PAYMENTS_ENABLED) and which providers have keys
   GET /api/status?case=ID&token=CLIENT_TOKEN -> also the case status, so the client's
                                              browser can see whether payment has been
                                              confirmed after returning from Stripe / Paystack. */

import { json, handle, requireEnv } from './_lib/http.js';
import { caseWithToken } from './_lib/cases.js';
import { SETTINGS, paymentOptions } from './_config/settings.js';

export const GET = handle(async (req) => {
  const payments = paymentOptions();
  const payments_enabled = SETTINGS.PAYMENTS_ENABLED;
  const q = new URL(req.url).searchParams;
  if (!q.get('case')) return json({ payments_enabled, payments });

  requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY');
  const row = await caseWithToken(q.get('case'), q.get('token'), 'client_token_hash', 'id,status');
  return json({ case_id: row.id, status: row.status, payments_enabled, payments });
});
