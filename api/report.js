/* GET /api/report?case=ID&token=REPORT_TOKEN — the finished report for the client.
   Only available once the investigator has published it (status "complete"). */

import { json, fail, handle, requireEnv } from './_lib/http.js';
import { caseWithToken } from './_lib/cases.js';
import { clientFindings } from './_lib/findings.js';

export const GET = handle(async (req) => {
  requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY');
  const q = new URL(req.url).searchParams;
  const row = await caseWithToken(
    q.get('case'), q.get('token'), 'report_token_hash',
    'id,status,subject,scan,preview,review,report_text,completed_at'
  );
  if (row.status !== 'complete') return fail('This report is not ready yet.', 404);

  const s = row.subject || {};
  return json({
    case_id: row.id,
    completed_at: row.completed_at,
    subject: {
      first_name: s.first_name, age: s.age, city: s.city, region: s.region,
      country: s.country, usernames: s.usernames || []
    },
    report_text: row.report_text || '',
    stats: {
      platforms_checked: row.preview?.usernames?.platforms_checked ?? 0,
      platforms_unverifiable: row.preview?.usernames?.platforms_unverifiable ?? 0,
      image_search: row.scan?.image?.status || 'skipped',
      web_search: row.scan?.web?.status || 'skipped'
    },
    findings: clientFindings(row.scan, row.review?.decisions)
  });
});
