#!/usr/bin/env node
// Finds working event feeds on a list of city / tourism / community websites.
// Usage: node scripts/probe-feeds.js domains.txt   (one domain or URL per line)
// 1. Tries known calendar platforms (WordPress Events Calendar, CivicPlus, Localist).
// 2. Reads the home and events pages for published iCal / RSS / Google Calendar links.
const fs = require('fs');
const { fetchFeed } = require('../lib/calendars');

const lines = fs.readFileSync(process.argv[2], 'utf8').split('\n').map((s) => s.replace(/#.*/, '').trim()).filter(Boolean);
const UA = 'Mozilla/5.0 (compatible; local-events-dashboard/1.0)';
const withTimeout = (ms) => ({ signal: AbortSignal.timeout(ms), redirect: 'follow', headers: { 'User-Agent': UA } });

async function tryFeed(feed) {
  const origFetch = global.fetch;
  global.fetch = (u, o = {}) => origFetch(u, { ...o, signal: AbortSignal.timeout(20000), redirect: 'follow' });
  try {
    const evs = await fetchFeed({ id: 'p', name: 'p', ...feed }, { days: 60 });
    return { ok: true, n: evs.length, sample: evs.slice(0, 4).map((e) => `${e.date} ${e.name}`) };
  } catch (e) {
    return { ok: false, err: String(e.message || e).slice(0, 80) };
  } finally {
    global.fetch = origFetch;
  }
}

async function getText(url) {
  try {
    const r = await fetch(url, withTimeout(15000));
    if (!r.ok) return '';
    return (await r.text()).slice(0, 2_000_000);
  } catch { return ''; }
}

function discover(html, base) {
  const out = new Set();
  const abs = (u) => { try { return new URL(u.replace(/&amp;/g, '&').replace(/^webcal:/i, 'https:'), base).href; } catch { return null; } };
  for (const m of html.matchAll(/href=["']([^"']+)["']/gi)) {
    const u = m[1];
    if (/\.ics(\?|$)|ical|icalendar|webcal:|outlook-ical|\/feed\/ical|tribe_events.*ical|rss.*(event|calendar)|(event|calendar).*rss|\/events\/feed/i.test(u)) { const a = abs(u); if (a) out.add(a); }
  }
  for (const m of html.matchAll(/calendar\.google\.com\/calendar\/(?:embed|u\/\d\/embed)\?[^"'\s>]*?src=([^&"'\s>]+)/gi)) {
    out.add(`https://calendar.google.com/calendar/ical/${m[1]}/public/basic.ics`);
  }
  for (const m of html.matchAll(/https?:\/\/[a-z0-9-]+\.libcal\.com[^"'\s<>]*/gi)) out.add(m[0].replace(/&amp;/g, '&'));
  for (const m of html.matchAll(/<link[^>]+type=["']application\/rss\+xml["'][^>]*>/gi)) {
    const h = m[0].match(/href=["']([^"']+)/i); if (h && /event|calendar/i.test(m[0])) { const a = abs(h[1]); if (a) out.add(a); }
  }
  return [...out].slice(0, 12);
}

async function probe(line) {
  const isUrl = /^https?:\/\//.test(line);
  const host = line.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const found = [];
  if (!isUrl) {
    const cands = [
      { type: 'tribe', url: `https://www.${host}` }, { type: 'tribe', url: `https://${host}` },
      { type: 'civicplus', url: `https://www.${host}` }, { type: 'civicplus', url: `https://${host}` },
      { type: 'localist', url: `https://events.${host}` }, { type: 'localist', url: `https://calendar.${host}` },
    ];
    for (const c of cands) {
      const r = await tryFeed(c);
      if (r.ok && r.n > 0) { found.push({ ...c, ...r }); break; }
    }
  }
  if (!found.length) {
    const pages = isUrl ? [line] : [`https://www.${host}/`, `https://www.${host}/events`, `https://www.${host}/calendar`, `https://www.${host}/events/`];
    const seen = new Set();
    for (const p of pages) {
      const html = await getText(p);
      if (!html) continue;
      for (const u of discover(html, p)) {
        if (seen.has(u)) continue; seen.add(u);
        if (/libcal\.com/.test(u) && !/ical|rss/.test(u)) { found.push({ type: 'libcal-page', url: u, ok: true, n: '?' }); continue; }
        const r = await tryFeed({ type: 'ics', url: u });
        if (r.ok) found.push({ type: 'ics', url: u, ...r });
        else found.push({ type: 'link', url: u, ok: false, err: r.err });
      }
    }
  }
  return { line, found };
}

(async () => {
  const results = [];
  const queue = [...lines];
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (queue.length) { const l = queue.shift(); results.push(await probe(l)); }
  }));
  results.sort((a, b) => a.line.localeCompare(b.line));
  for (const r of results) {
    const good = r.found.filter((f) => f.ok);
    if (!r.found.length) { console.log(`NONE  ${r.line}`); continue; }
    for (const f of r.found) console.log(`${f.ok ? 'FOUND' : 'LINK '} ${r.line} ${f.type} ${f.url} ${f.ok ? 'n=' + f.n + ' :: ' + (f.sample || []).join(' | ') : f.err}`);
    if (!good.length) console.log(`NONE  ${r.line} (links only)`);
  }
})();
