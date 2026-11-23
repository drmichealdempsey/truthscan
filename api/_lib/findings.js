/* turns stored raw scan data + admin decisions into report findings.
   Decision keys are stable because scan data never changes after the scan. */

export const DECISIONS = ['unreviewed', 'confirmed', 'not_confirmed', 'exclude'];

export function usernameKey(platformName, username) {
  return `u:${platformName}:${username}`;
}

/* every item the admin can review, with its key and current decision */
export function reviewItems(scan, decisions = {}) {
  const d = key => decisions[key] || 'unreviewed';
  const usernames = [];
  for (const p of scan?.usernames?.platforms || []) {
    for (const h of p.hits) {
      const key = usernameKey(p.name, h.username);
      usernames.push({
        key, platform: p.name, category: p.category, username: h.username,
        url: h.url, state: h.state, http: h.http ?? null, decision: d(key)
      });
    }
  }
  const image = (scan?.image?.matches || []).map((m, i) => ({ key: `i:${i}`, ...m, decision: d(`i:${i}`) }));
  const web = (scan?.web?.results || []).map((r, i) => ({ key: `w:${i}`, ...r, decision: d(`w:${i}`) }));
  return { usernames, image, web };
}

/* what the client sees: automatic hits plus anything the admin confirmed,
   minus anything the admin excluded */
export function clientFindings(scan, decisions = {}) {
  const items = reviewItems(scan, decisions);
  const keep = (auto) => (x) => x.decision !== 'exclude' && (auto(x) || x.decision === 'confirmed');
  const order = { confirmed: 0, unreviewed: 1, not_confirmed: 2 };
  const sort = list => list.sort((a, b) => order[a.decision] - order[b.decision]);

  return {
    usernames: sort(items.usernames.filter(keep(x => x.state === 'found')).map(x => ({
      platform: x.platform, category: x.category, username: x.username, url: x.url, decision: x.decision
    }))),
    image: sort(items.image.filter(keep(() => true)).map(x => ({
      domain: x.domain, image_url: x.image_url, backlinks: x.backlinks, decision: x.decision
    }))),
    web: sort(items.web.filter(keep(x => x.relevant)).map(x => ({
      title: x.title, url: x.url, description: x.description, decision: x.decision
    })))
  };
}
