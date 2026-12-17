// Shared logic: geocode an address and pull nearby events from the
// Ticketmaster Discovery API. Used by the daily refresh script and the
// live /api/events endpoint.

const TM_URL = 'https://app.ticketmaster.com/discovery/v2/events.json';
const UA = 'local-events-dashboard/1.0';

// ---------- geocoding ----------

async function geocodeCensus(address) {
  const u = new URL('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress');
  u.searchParams.set('address', address);
  u.searchParams.set('benchmark', 'Public_AR_Current');
  u.searchParams.set('format', 'json');
  const res = await fetch(u, { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;
  const json = await res.json();
  const m = json?.result?.addressMatches?.[0];
  if (!m) return null;
  return { lat: m.coordinates.y, lng: m.coordinates.x, matched: m.matchedAddress, source: 'census' };
}

async function geocodeNominatim(address) {
  const u = new URL('https://nominatim.openstreetmap.org/search');
  u.searchParams.set('q', address);
  u.searchParams.set('format', 'json');
  u.searchParams.set('limit', '1');
  u.searchParams.set('countrycodes', 'us');
  const res = await fetch(u, { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;
  const json = await res.json();
  if (!json[0]) return null;
  return { lat: Number(json[0].lat), lng: Number(json[0].lon), matched: json[0].display_name, source: 'osm' };
}

async function geocode(address) {
  const tries = [geocodeCensus, geocodeNominatim];
  for (const fn of tries) {
    try {
      const r = await fn(address);
      if (r) return r;
    } catch (_) { /* try next */ }
  }
  return null;
}

// ---------- helpers ----------

const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
function geohash(lat, lng, precision = 9) {
  let latR = [-90, 90], lngR = [-180, 180], hash = '', bit = 0, ch = 0, even = true;
  while (hash.length < precision) {
    const r = even ? lngR : latR;
    const v = even ? lng : lat;
    const mid = (r[0] + r[1]) / 2;
    if (v >= mid) { ch = (ch << 1) | 1; r[0] = mid; } else { ch = ch << 1; r[1] = mid; }
    even = !even;
    if (++bit === 5) { hash += B32[ch]; bit = 0; ch = 0; }
  }
  return hash;
}

function milesBetween(a, b) {
  const R = 3958.8, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const isoNoMs = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Rough "crowd draw" score, 1-5, to help rank what matters for marketing.
function drawScore(ev) {
  let s = 2;
  const seg = (ev.segment || '').toLowerCase();
  const venue = (ev.venue || '').toLowerCase();
  if (seg === 'sports' || seg === 'music') s += 1;
  if (/stadium|arena|amphitheat|coliseum|center|centre|field|park|fairground|speedway|pavilion/.test(venue)) s += 1;
  if (ev.distanceMiles != null && ev.distanceMiles <= 2) s += 1;
  if (ev.priceMax && ev.priceMax >= 150) s += 1;
  return Math.max(1, Math.min(5, s));
}

function normalize(e, origin) {
  const v = e._embedded?.venues?.[0] || {};
  const vLoc = v.location ? { lat: Number(v.location.latitude), lng: Number(v.location.longitude) } : null;
  const c = e.classifications?.[0] || {};
  const price = e.priceRanges?.[0];
  const img = (e.images || []).filter((i) => i.ratio === '16_9').sort((a, b) => a.width - b.width).find((i) => i.width >= 300) || e.images?.[0];
  const ev = {
    id: e.id,
    name: e.name,
    url: e.url,
    date: e.dates?.start?.localDate || null,
    time: e.dates?.start?.localTime || null,
    dateTBA: !!(e.dates?.start?.dateTBA || e.dates?.start?.dateTBD),
    status: e.dates?.status?.code || null,
    segment: c.segment?.name && c.segment.name !== 'Undefined' ? c.segment.name : null,
    genre: c.genre?.name && c.genre.name !== 'Undefined' ? c.genre.name : null,
    venue: v.name || null,
    venueAddress: [v.address?.line1, v.city?.name, v.state?.stateCode].filter(Boolean).join(', ') || null,
    distanceMiles: vLoc && origin ? Math.round(milesBetween(origin, vLoc) * 10) / 10 : (e.distance ?? null),
    priceMin: price?.min ?? null,
    priceMax: price?.max ?? null,
    image: img?.url || null,
  };
  ev.draw = drawScore(ev);
  return ev;
}

// ---------- Ticketmaster ----------

async function tmGet(params, attempt = 0) {
  const u = new URL(TM_URL);
  for (const [k, val] of Object.entries(params)) u.searchParams.set(k, String(val));
  const res = await fetch(u, { headers: { 'User-Agent': UA } });
  if (res.status === 429 && attempt < 4) {
    await sleep(1000 * (attempt + 1));
    return tmGet(params, attempt + 1);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Ticketmaster ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

async function fetchEvents({ apiKey, lat, lng, radiusMiles = 10, days = 60, now = new Date() }) {
  if (!apiKey) throw new Error('Missing TICKETMASTER_API_KEY');
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + days * 86400000);
  const origin = { lat, lng };
  const base = {
    apikey: apiKey,
    geoPoint: geohash(lat, lng),
    radius: Math.round(radiusMiles),
    unit: 'miles',
    startDateTime: isoNoMs(start),
    endDateTime: isoNoMs(end),
    size: 200,
    sort: 'date,asc',
    locale: '*',
  };
  const out = [];
  // Ticketmaster caps deep paging at size * page < 1000.
  for (let page = 0; page < 5; page++) {
    const json = await tmGet({ ...base, page });
    const evs = json._embedded?.events || [];
    for (const e of evs) out.push(normalize(e, origin));
    const total = json.page?.totalPages ?? 0;
    if (page + 1 >= total || evs.length === 0) break;
    await sleep(250); // stay under 5 req/sec
  }
  // Drop cancelled events and duplicates (same show listed for multiple ticket types).
  const seen = new Set();
  return out
    .filter((e) => e.status !== 'cancelled')
    .filter((e) => (e.distanceMiles == null ? true : e.distanceMiles <= radiusMiles + 0.5))
    .filter((e) => {
      const key = `${(e.name || '').toLowerCase()}|${e.date}|${e.time}|${(e.venue || '').toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

module.exports = { geocode, fetchEvents, geohash, milesBetween, normalize, drawScore };
