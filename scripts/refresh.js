#!/usr/bin/env node
// Daily job: geocode each restaurant and save upcoming nearby events
// to data/events.json, which the dashboard reads.
const fs = require('fs');
const path = require('path');
const { geocode, fetchEvents } = require('../lib/events');

const ROOT = path.join(__dirname, '..');
const CONFIG = path.join(ROOT, 'locations.json');
const GEOCACHE = path.join(ROOT, 'data', 'geocache.json');
const OUT = path.join(ROOT, 'data', 'events.json');

const readJson = (p, fallback) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback);

async function main() {
  const apiKey = process.env.TICKETMASTER_API_KEY;
  if (!apiKey) {
    console.error('TICKETMASTER_API_KEY is not set');
    process.exit(1);
  }
  const cfg = readJson(CONFIG);
  const cache = readJson(GEOCACHE, {});
  const prev = readJson(OUT, { locations: [] });
  const results = [];
  let failures = 0;

  for (const loc of cfg.locations) {
    const radius = loc.radiusMiles || cfg.defaultRadiusMiles || 10;
    const row = { ...loc, radiusMiles: radius };
    try {
      let geo = loc.lat && loc.lng ? { lat: loc.lat, lng: loc.lng, source: 'config' } : cache[loc.geocodeAddress || loc.address];
      if (!geo) {
        const q = loc.geocodeAddress || loc.address;
        geo = await geocode(q);
        if (!geo) throw new Error(`Could not find coordinates for "${q}"`);
        cache[q] = geo;
      }
      Object.assign(row, { lat: geo.lat, lng: geo.lng, matchedAddress: geo.matched || null });
      row.events = await fetchEvents({ apiKey, lat: geo.lat, lng: geo.lng, radiusMiles: radius, days: cfg.lookaheadDays || 60 });
      console.log(`${loc.name}: ${row.events.length} events`);
    } catch (err) {
      failures++;
      console.error(`${loc.name}: ${err.message}`);
      // Keep yesterday's events rather than showing an empty location.
      const old = prev.locations.find((p) => p.id === loc.id);
      row.events = old?.events || [];
      row.error = err.message;
      if (old?.lat) Object.assign(row, { lat: old.lat, lng: old.lng });
    }
    results.push(row);
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(GEOCACHE, JSON.stringify(cache, null, 2) + '\n');
  fs.writeFileSync(
    OUT,
    JSON.stringify({ brand: cfg.brand || null, generatedAt: new Date().toISOString(), source: 'Ticketmaster Discovery API', lookaheadDays: cfg.lookaheadDays || 60, locations: results }, null, 1) + '\n'
  );
  console.log(`Wrote ${OUT}`);
  if (failures === cfg.locations.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
