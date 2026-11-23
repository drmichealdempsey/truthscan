/* Profile Check — the instant public-data scan.
   Only requests logged-out, publicly reachable URLs. No logins, no scraping
   behind logins, no location lookups. */

import { PLATFORMS } from '../_config/platforms.js';
import { SETTINGS } from '../_config/settings.js';

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
};

/* bot-challenge pages mean "we couldn't tell", never "found" */
const CHALLENGE_MARKERS = [
  '<title>Just a moment...</title>',
  'cf-chl-',
  'px-captcha',
  'Please verify you are a human',
  'Request unsuccessful. Incapsula',
  '<title>Client Challenge</title>'
];

const BLOCKED_STATUSES = new Set([401, 403, 407, 429, 451]);

/* ─────────────────────────────────────────────
   USERNAME SWEEP
───────────────────────────────────────────── */

export async function checkUsernames(usernames) {
  if (!usernames.length) {
    return { status: 'skipped', reason: 'no_usernames', platforms: [], summary: emptyUsernameSummary() };
  }

  const control = 'ct' + randomLower(14); /* a username that cannot exist */
  const results = PLATFORMS.map(p => ({
    name: p.name,
    category: p.category,
    control: null,
    manual: p.check === 'manual',
    hits: usernames.map(u => ({
      username: u,
      url: profileUrl(p, u),
      state: p.check === 'manual' ? 'manual' : (allowed(p, u) ? null : 'skipped')
    }))
  }));

  /* build the task list: one control probe + one probe per username, per platform */
  const tasks = [];
  PLATFORMS.forEach((p, i) => {
    if (!results[i].hits.some(h => h.state === null)) {
      results[i].control = { state: 'skipped' };
      return;
    }
    tasks.push(async () => { results[i].control = await probe(p, control); });
    results[i].hits.forEach(h => {
      if (h.state === null) tasks.push(async () => Object.assign(h, await probe(p, h.username)));
    });
  });

  await runPool(tasks, SETTINGS.usernameConcurrency);

  /* a platform only counts if the impossible username came back "not found" */
  for (const r of results) {
    const verifiable = r.control?.state === 'not_found';
    r.verifiable = verifiable;
    for (const h of r.hits) {
      h.raw_state = h.state;
      if (!['skipped', 'manual'].includes(h.state) && !verifiable) h.state = 'unverifiable';
    }
  }

  return { status: 'ok', control_username: control, platforms: results, summary: summarise(results) };
}

function summarise(results) {
  const s = emptyUsernameSummary();
  for (const r of results) {
    if (r.manual) { s.platforms_manual++; continue; }
    if (r.control?.state === 'skipped') continue;
    s.platforms_checked++;
    if (!r.verifiable) { s.platforms_unverifiable++; continue; }
    const found = r.hits.filter(h => h.state === 'found').length;
    s.found += found;
    if (found) s.platforms_with_hits++;
  }
  return s;
}

function emptyUsernameSummary() {
  return { found: 0, platforms_with_hits: 0, platforms_checked: 0, platforms_unverifiable: 0, platforms_manual: 0 };
}

function allowed(p, u) {
  return !p.pattern || new RegExp(p.pattern).test(u);
}

function profileUrl(p, u) {
  return p.url.replaceAll('{u}', encodeURIComponent(u));
}

async function probe(p, username) {
  const target = (p.probe || p.url).replaceAll('{u}', encodeURIComponent(username));
  let res, body;
  try {
    res = await fetch(target, {
      redirect: 'follow',
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(SETTINGS.requestTimeoutMs)
    });
    body = (await res.text()).slice(0, 2_000_000);
  } catch (err) {
    return { state: 'error', http: null, note: err.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
  return { ...classify(p, username, res, body), http: res.status };
}

/* exported for the platform calibration script */
export function classify(p, username, res, body) {
  const status = res.status;
  const notFoundStatus = p.notFoundStatus || [404, 410];

  if (notFoundStatus.includes(status)) return { state: 'not_found' };
  if (BLOCKED_STATUSES.has(status) || status >= 500) return { state: 'blocked' };
  if (CHALLENGE_MARKERS.some(m => body.includes(m))) return { state: 'blocked', note: 'bot challenge' };

  if (p.check === 'text') {
    if (p.notFoundExact != null && body.trim() === p.notFoundExact) return { state: 'not_found' };
    if ((p.notFound || []).some(t => body.includes(t))) return { state: 'not_found' };
  }

  /* redirected somewhere that no longer mentions the username (login wall, home page) */
  if (res.redirected && !decodeURIComponent(res.url).toLowerCase().includes(username.toLowerCase())) {
    return p.check === 'redirect' ? { state: 'not_found' } : { state: 'blocked', note: 'redirected away' };
  }

  if (status >= 200 && status < 300) {
    if (p.foundText) {
      const lower = body.toLowerCase();
      const ok = p.foundText.some(t => lower.includes(t.replaceAll('{u}', username).toLowerCase()));
      if (!ok) return { state: 'not_found', note: 'profile marker missing' };
    }
    return { state: 'found' };
  }
  return { state: 'unknown' };
}

/* ─────────────────────────────────────────────
   REVERSE IMAGE SEARCH (TinEye)
───────────────────────────────────────────── */

export async function reverseImageSearch(photo) {
  if (!photo) return { status: 'skipped', reason: 'no_photo', matches: [] };
  const key = process.env.TINEYE_API_KEY;
  if (!key) return { status: 'skipped', reason: 'not_configured', matches: [] };

  try {
    const form = new FormData();
    form.append('image_upload', new Blob([photo.bytes], { type: photo.mime }), 'photo' + photo.ext);
    const res = await fetch('https://api.tineye.com/rest/search/?limit=50&sort=score&order=desc', {
      method: 'POST',
      headers: { 'x-api-key': key },
      body: form,
      signal: AbortSignal.timeout(25_000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || (data.code && data.code !== 200)) {
      console.error('TinEye error:', res.status, JSON.stringify(data).slice(0, 500));
      return { status: 'error', reason: `tineye_${res.status}`, matches: [] };
    }
    const matches = (data.results?.matches || []).slice(0, SETTINGS.maxImageMatchesStored).map(m => ({
      domain: m.domain || '',
      score: m.score ?? null,
      image_url: m.image_url || '',
      backlinks: (m.backlinks || []).slice(0, 5).map(b => ({
        page: b.backlink || '',
        image: b.url || '',
        crawl_date: b.crawl_date || ''
      }))
    }));
    return { status: 'ok', total_reported: data.stats?.total_results ?? matches.length, matches };
  } catch (err) {
    console.error('TinEye request failed:', err);
    return { status: 'error', reason: 'tineye_network', matches: [] };
  }
}

/* ─────────────────────────────────────────────
   PUBLIC WEB SEARCH (Brave Search API)
───────────────────────────────────────────── */

export async function webSearch(subject) {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return { status: 'skipped', reason: 'not_configured', results: [], queries: [] };

  const queries = [
    { q: `${subject.first_name} ${subject.city} ${subject.age}`, kind: 'name_city_age' },
    ...subject.usernames.map(u => ({ q: `"${u}"`, kind: 'username', username: u }))
  ];

  const seen = new Map();
  const log = [];
  let anyOk = false;

  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    if (i > 0) await sleep(1100); /* Brave free tier allows ~1 request per second */
    const out = await braveQuery(key, query.q);
    log.push({ q: query.q, status: out.status, count: out.results.length });
    if (out.status !== 'ok') continue;
    anyOk = true;
    for (const r of out.results) {
      if (seen.has(r.url)) continue;
      seen.set(r.url, { ...r, query: query.q, ...relevance(r, subject, query) });
    }
  }

  if (!anyOk) return { status: 'error', reason: 'brave_failed', results: [], queries: log };

  const all = [...seen.values()];
  /* relevant results first, then keep the top N */
  all.sort((a, b) => Number(b.relevant) - Number(a.relevant));
  return { status: 'ok', results: all.slice(0, SETTINGS.maxWebResultsStored), queries: log };
}

async function braveQuery(key, q, retry = true) {
  try {
    const url = 'https://api.search.brave.com/res/v1/web/search?count=10&safesearch=off&q=' + encodeURIComponent(q);
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json', 'X-Subscription-Token': key },
      signal: AbortSignal.timeout(SETTINGS.requestTimeoutMs)
    });
    if (res.status === 429 && retry) {
      await sleep(1500);
      return braveQuery(key, q, false);
    }
    if (!res.ok) {
      console.error('Brave error:', res.status, (await res.text()).slice(0, 300));
      return { status: 'error', results: [] };
    }
    const data = await res.json();
    const results = (data.web?.results || []).map(r => ({
      title: stripTags(r.title),
      url: r.url,
      description: stripTags(r.description)
    }));
    return { status: 'ok', results };
  } catch (err) {
    console.error('Brave request failed:', err);
    return { status: 'error', results: [] };
  }
}

/* a web result only counts toward the preview if it actually mentions the details */
function relevance(r, subject, query) {
  const text = `${r.title} ${r.description} ${r.url}`.toLowerCase();
  if (query.kind === 'username') {
    const hit = text.includes(query.username.toLowerCase());
    return { relevant: hit, matched_on: hit ? `username "${query.username}"` : null };
  }
  const name = new RegExp(`\\b${escapeRegex(subject.first_name.toLowerCase())}\\b`);
  const city = subject.city.toLowerCase();
  const hit = name.test(text) && text.includes(city);
  return { relevant: hit, matched_on: hit ? 'first name + city' : null };
}

/* ─────────────────────────────────────────────
   HELPERS
───────────────────────────────────────────── */

async function runPool(tasks, size) {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, tasks.length) }, async () => {
    while (next < tasks.length) {
      const t = tasks[next++];
      try { await t(); } catch (err) { console.error('probe task failed:', err); }
    }
  });
  await Promise.all(workers);
}

function randomLower(n) {
  const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return [...crypto.getRandomValues(new Uint8Array(n))].map(x => a[x % a.length]).join('');
}

function stripTags(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .trim();
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
