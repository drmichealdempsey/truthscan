/* Optional public web search for a Profile Check request (Brave Search API).
   Runs only when BRAVE_SEARCH_API_KEY is set. Results are for the investigator
   (admin page + notification email); the visitor never sees them. */

import { SETTINGS } from '../_config/settings.js';

export async function webSearch(subject) {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return { status: 'skipped', reason: 'not_configured', results: [], queries: [] };

  const q = `${subject.first_name} ${subject.city} ${subject.age}`;
  const out = await braveQuery(key, q);
  const queries = [{ q, status: out.status, count: out.results.length }];
  if (out.status !== 'ok') return { status: 'error', reason: 'brave_failed', results: [], queries };

  const seen = new Map();
  for (const r of out.results) {
    if (!seen.has(r.url)) seen.set(r.url, { ...r, query: q, ...relevance(r, subject) });
  }
  const all = [...seen.values()];
  /* relevant results first, then keep the top N */
  all.sort((a, b) => Number(b.relevant) - Number(a.relevant));
  return { status: 'ok', results: all.slice(0, SETTINGS.maxWebResultsStored), queries };
}

/* counts for the email and admin list */
export function webSummary(web = {}) {
  const results = web.results || [];
  return { status: web.status || 'skipped', reason: web.reason || null, results: results.filter(r => r.relevant).length, stored: results.length };
}

async function braveQuery(key, q, retry = true) {
  try {
    const url = 'https://api.search.brave.com/res/v1/web/search?count=10&safesearch=off&q=' + encodeURIComponent(q);
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json', 'X-Subscription-Token': key },
      signal: AbortSignal.timeout(SETTINGS.requestTimeoutMs)
    });
    if (res.status === 429 && retry) {
      await new Promise(r => setTimeout(r, 1500));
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

/* a result only counts if it mentions both the first name and the city */
function relevance(r, subject) {
  const text = `${r.title} ${r.description} ${r.url}`.toLowerCase();
  const name = new RegExp(`\\b${escapeRegex(subject.first_name.toLowerCase())}\\b`);
  const hit = name.test(text) && text.includes(subject.city.toLowerCase());
  return { relevant: hit, matched_on: hit ? 'first name + city' : null };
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
