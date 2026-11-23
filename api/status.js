/* GET /api/status?case=ID&token=CLIENT_TOKEN — lets the client's browser see whether
   payment has been confirmed after returning from Stripe / Paystack. */

import { json, handle, requireEnv } from './_lib/http.js';
import { caseWithToken } from './_lib/cases.js';

export const GET = handle(async (req) => {
  requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY');
  const q = new URL(req.url).searchParams;
  const row = await caseWithToken(q.get('case'), q.get('token'), 'client_token_hash', 'id,status');
  return json({ case_id: row.id, status: row.status });
});
