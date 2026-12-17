#!/usr/bin/env node
// Finds working event feeds on a list of city / tourism websites.
// Usage: node scripts/probe-feeds.js domains.txt   (one domain per line)
const fs = require('fs');
const { fetchFeed } = require('../lib/calendars');

const domains = fs.readFileSync(process.argv[2], 'utf8').split('\n').map((s) => s.replace(/#.*/, '').trim()).filter(Boolean);

async function tryFeed(feed) {
  const ctl = AbortSignal.timeout(20000);
  const origFetch = global.fetch;
  global.fetch = (u, o = {}) => origFetch(u, { ...o, signal: ctl, redirect: 'follow' });
  try {
    const evs = await fetchFeed({ id: 'p', name: feed.url, ...feed }, { days: 60 });
    return { ok: true, n: evs.length, sample: evs.slice(0, 3).map((e) => `${e.date} ${e.name}`) };
  } catch (e) {
    return { ok: false, err: String(e.message || e).slice(0, 80) };
  } finally {
    global.fetch = origFetch;
  }
}

(async () => {
  const results = [];
  await Promise.all(domains.map(async (d) => {
    const host = d.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const cands = [
      { type: 'tribe', url: `https://${host}` },
      { type: 'tribe', url: `https://www.${host}` },
      { type: 'civicplus', url: `https://${host}` },
      { type: 'civicplus', url: `https://www.${host}` },
      { type: 'localist', url: `https://${host}` },
      { type: 'localist', url: `https://events.${host}` },
      { type: 'localist', url: `https://calendar.${host}` },
    ];
    for (const c of cands) {
      const r = await tryFeed(c);
      if (r.ok) results.push({ domain: d, ...c, ...r });
      if (r.ok && r.n > 0) break;
    }
    if (!results.find((r) => r.domain === d)) results.push({ domain: d, ok: false });
  }));
  results.sort((a, b) => a.domain.localeCompare(b.domain));
  for (const r of results) console.log(r.ok ? `FOUND ${r.domain} ${r.type} ${r.url} n=${r.n} :: ${r.sample.join(' | ')}` : `NONE  ${r.domain}`);
  fs.writeFileSync('probe-results.json', JSON.stringify(results, null, 1));
})();
