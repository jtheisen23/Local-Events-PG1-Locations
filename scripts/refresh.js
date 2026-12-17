#!/usr/bin/env node
// Daily job: for each restaurant, collect upcoming nearby events from
// Ticketmaster and from the city/tourism calendars in feeds.json, then
// save everything to data/events.json, which the dashboard reads.
const fs = require('fs');
const path = require('path');
const { geocode, fetchEvents, milesBetween } = require('../lib/events');
const { fetchFeed } = require('../lib/calendars');
const { nwsPoint, forecast } = require('../lib/weather');
const { fetchNews } = require('../lib/news');
const { fetchAllRoads, roadsNear } = require('../lib/roads');

const ROOT = path.join(__dirname, '..');
const CONFIG = path.join(ROOT, 'locations.json');
const FEEDS = path.join(ROOT, 'feeds.json');
const NEWS = path.join(ROOT, 'news.json');
const GEOCACHE = path.join(ROOT, 'data', 'geocache.json');
const OUT = path.join(ROOT, 'data', 'events.json');

const readJson = (p, fallback) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback);
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function feedMatches(feed, loc) {
  if (feed.locations && feed.locations.includes(loc.id)) return true;
  const addr = loc.address.toLowerCase();
  return (feed.cities || []).some((c) => {
    const [city, st] = c.split(',').map((x) => x.trim().toLowerCase());
    return addr.includes(`, ${city},`) && (!st || addr.includes(`, ${st}`));
  });
}

function dedupe(events) {
  const seen = new Map();
  for (const e of events) {
    const key = `${norm(e.name).slice(0, 40)}|${e.date}`;
    const prev = seen.get(key);
    // Prefer the Ticketmaster copy (it has distance and prices), else the first seen.
    if (!prev || (prev.source !== 'Ticketmaster' && e.source === 'Ticketmaster')) seen.set(key, e);
  }
  return [...seen.values()].sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}

async function main() {
  const apiKey = process.env.TICKETMASTER_API_KEY;
  if (!apiKey) console.warn('TICKETMASTER_API_KEY is not set; skipping Ticketmaster and using calendars only.');
  const cfg = readJson(CONFIG);
  const feeds = readJson(FEEDS, { feeds: [] }).feeds.filter((f) => !f.disabled);
  const extraNews = [];
  // Feeds added from the dashboard.
  try {
    const r = await fetch(process.env.CUSTOM_FEEDS_URL || 'https://local-events-dashboard.vercel.app/api/feeds', { signal: AbortSignal.timeout(20000) });
    if (r.ok) {
      const custom = (await r.json()).feeds || [];
      for (const f of custom) (f.type === 'news' ? extraNews : feeds).push({ ...f, name: f.name + ' (added)' });
      console.log(`custom feeds: ${custom.length}`);
    }
  } catch (err) { console.warn(`custom feeds: ${err.message}`); }
  const days = cfg.lookaheadDays || 60;
  const cache = readJson(GEOCACHE, {});
  const prev = readJson(OUT, { locations: [] });
  const feedStatus = [];

  // 1. Calendars: fetch each feed once.
  const feedEvents = new Map();
  for (const feed of feeds) {
    try {
      const evs = await fetchFeed(feed, { days, timeZone: feed.timeZone || 'America/New_York' });
      feedEvents.set(feed.id, evs);
      feedStatus.push({ id: feed.id, name: feed.name, ok: true, events: evs.length });
      console.log(`feed ${feed.name}: ${evs.length} events`);
    } catch (err) {
      feedStatus.push({ id: feed.id, name: feed.name, ok: false, error: err.message });
      console.error(`feed ${feed.name}: ${err.message}`);
    }
  }

  // Place calendar events on the map when their venue is a street address (cached).
  const ADDR = /\d+\s+\S.*\b(st|street|rd|road|ave|avenue|blvd|boulevard|hwy|highway|pkwy|parkway|dr|drive|way|ln|lane|ct|court|pl|place|sq|square|plaza|pike|turnpike|cir|circle)\b/i;
  let newGeocodes = 0;
  for (const feed of feeds) {
    const evs = feedEvents.get(feed.id) || [];
    const area = (feed.cities || [])[0] || '';
    for (const e of evs) {
      if (!e.venue || !ADDR.test(e.venue)) continue;
      const q = /,\s*[A-Z]{2}\b/.test(e.venue) ? e.venue : `${e.venue}, ${area}`;
      const key = 'venue:' + q.toLowerCase();
      if (!(key in cache) && newGeocodes < 300) {
        newGeocodes++;
        try { const g = await geocode(q); cache[key] = g ? { lat: g.lat, lng: g.lng } : null; } catch (_) { /* skip */ }
      }
      if (cache[key]) e.geo = cache[key];
    }
  }
  console.log(`venue geocodes this run: ${newGeocodes}`);

  // Road work and closures (state DOT feeds).
  const roads = await fetchAllRoads();
  roads.status.forEach((r) => console.log(`roads ${r.name}: ${r.ok ? r.items + ' items' : r.error}`));

  // News: fetch each paper once.
  const newsFeeds = readJson(NEWS, { feeds: [] }).feeds.filter((f) => !f.disabled).concat(extraNews);
  const newsItems = new Map();
  for (const nf of newsFeeds) {
    try {
      const items = await fetchNews(nf);
      newsItems.set(nf.id, items);
      console.log(`news ${nf.name}: ${items.length} stories`);
    } catch (err) {
      console.error(`news ${nf.name}: ${err.message}`);
    }
  }

  // 2. Per location: Ticketmaster + matching calendars.
  const results = [];
  let tmFailures = 0;
  for (const loc of cfg.locations) {
    const radius = loc.radiusMiles || cfg.defaultRadiusMiles || 10;
    const row = { ...loc, radiusMiles: radius, sources: [] };
    const old = prev.locations.find((p) => p.id === loc.id);
    let events = [];
    // Coordinates (needed for Ticketmaster and weather).
    const q = loc.geocodeAddress || loc.address;
    let geo = loc.lat && loc.lng ? { lat: loc.lat, lng: loc.lng, source: 'config' } : cache[q];
    if (!geo) {
      try {
        geo = await geocode(q);
        if (geo) cache[q] = geo;
      } catch (_) { /* handled below */ }
    }
    if (geo) Object.assign(row, { lat: geo.lat, lng: geo.lng });
    else row.error = `Could not find coordinates for "${q}"`;

    // Weather
    if (geo) {
      try {
        if (!geo.forecastUrl) { Object.assign(geo, await nwsPoint(geo.lat, geo.lng)); cache[q] = geo; }
        row.weather = await forecast(geo.forecastUrl);
      } catch (err) {
        console.error(`${loc.name} weather: ${err.message}`);
        row.weather = old?.weather || [];
      }
    }

    if (apiKey) {
      try {
        if (!geo) throw new Error(row.error);
        const tm = await fetchEvents({ apiKey, lat: geo.lat, lng: geo.lng, radiusMiles: radius, days });
        tm.forEach((e) => { e.source = 'Ticketmaster'; });
        events.push(...tm);
        row.sources.push('Ticketmaster');
      } catch (err) {
        tmFailures++;
        console.error(`${loc.name}: ${err.message}`);
        row.error = err.message;
        events.push(...(old?.events || []).filter((e) => e.source === 'Ticketmaster' || !e.source));
      }
    }
    for (const feed of feeds) {
      if (!feedMatches(feed, loc)) continue;
      const evs = feedEvents.get(feed.id);
      if (evs) {
        events.push(...evs.map((e) => {
          const { geo: g, ...rest } = e;
          if (g && geo) rest.distanceMiles = Math.round(milesBetween(geo, g) * 10) / 10;
          return rest;
        }));
        row.sources.push(feed.name);
      }
      else events.push(...(old?.events || []).filter((e) => e.source === feed.name)); // keep yesterday's on failure
    }
    row.events = dedupe(events);
    if (geo) row.roads = roadsNear(roads.items, geo, 5);
    const news = [];
    for (const nf of newsFeeds) if (feedMatches(nf, loc)) news.push(...(newsItems.get(nf.id) || (old?.news || []).filter((n) => n.source === nf.name)));
    const seenUrl = new Set();
    row.news = news.filter((n) => !seenUrl.has(n.url) && seenUrl.add(n.url)).sort((a, b) => (b.published || '').localeCompare(a.published || '')).slice(0, 12);
    console.log(`${loc.name}: ${row.events.length} events`);
    results.push(row);
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(GEOCACHE, JSON.stringify(cache, null, 2) + '\n');
  fs.writeFileSync(
    OUT,
    JSON.stringify({
      brand: cfg.brand || null,
      ticketmaster: !!apiKey,
      generatedAt: new Date().toISOString(),
      source: ['Ticketmaster', ...new Set(feeds.map((f) => f.name))].join(', '),
      lookaheadDays: days,
      feeds: feedStatus,
      locations: results,
    }, null, 1) + '\n'
  );
  console.log(`Wrote ${OUT}`);
  if (apiKey && tmFailures === cfg.locations.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
