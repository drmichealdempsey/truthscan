/* turns stored web search results + admin decisions into report findings.
   Decision keys ("w:<index>") are stable because results never change after saving. */

export const DECISIONS = ['unreviewed', 'confirmed', 'not_confirmed', 'exclude'];

/* every item the admin can review, with its key and current decision */
export function reviewItems(scan, decisions = {}) {
  const d = key => decisions[key] || 'unreviewed';
  const web = (scan?.web?.results || []).map((r, i) => ({ key: `w:${i}`, ...r, decision: d(`w:${i}`) }));
  return { web };
}

/* what the client sees in an (optional) report: relevant results plus anything the
   admin confirmed, minus anything the admin excluded */
export function clientFindings(scan, decisions = {}) {
  const items = reviewItems(scan, decisions);
  const order = { confirmed: 0, unreviewed: 1, not_confirmed: 2 };
  return {
    web: items.web
      .filter(x => x.decision !== 'exclude' && (x.relevant || x.decision === 'confirmed'))
      .sort((a, b) => order[a.decision] - order[b.decision])
      .map(x => ({ title: x.title, url: x.url, description: x.description, decision: x.decision }))
  };
}
