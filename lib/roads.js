// Road work and closures near each store, from state DOT feeds.
//   Alabama  - ALGO Traffic (public)
//   Maryland - CHART (public)
//   North Carolina - DriveNC (free developer key: DRIVENC_API_KEY)
// Virginia, Tennessee and Georgia 511 data need an account; not wired yet.
const { milesBetween } = require('./events');
const UA = 'local-events-dashboard/1.0';

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const iso = (t) => (t == null ? null : new Date(typeof t === 'number' && t < 1e12 ? t * 1000 : t).toISOString());

async function alabama() {
  const j = await getJson('https://api.algotraffic.com/v4.0/TrafficEvents');
  return j.filter((e) => e.active !== false && e.startLocation).map((e) => ({
    state: 'AL', type: e.type, title: e.title, where: e.subTitle || e.shortSubTitle || '',
    detail: e.description || '', start: iso(e.start), end: iso(e.end), severity: e.severity || null,
    lat: e.startLocation.latitude, lng: e.startLocation.longitude,
  }));
}

async function maryland() {
  const j = await getJson('https://chartexp1.sha.maryland.gov/CHARTExportClientService/getEventMapDataJSON.do');
  return (j.data || []).filter((e) => !e.closed && e.lat && e.lon).map((e) => ({
    state: 'MD', type: e.incidentType || e.type || 'Event', title: e.name || e.description, where: e.county ? `${e.county} County` : '',
    detail: e.description || '', start: iso(e.createTime), end: null, severity: null, lat: e.lat, lng: e.lon,
  }));
}

async function northCarolina() {
  const key = process.env.DRIVENC_API_KEY;
  if (!key) return [];
  const j = await getJson(`https://www.drivenc.gov/api/v2/get/event?key=${encodeURIComponent(key)}&format=json`);
  return (Array.isArray(j) ? j : j.events || []).filter((e) => e.Latitude && e.Longitude).map((e) => ({
    state: 'NC', type: e.EventSubType || e.EventType, title: e.Description ? e.Description.split('.')[0] : e.EventType, where: e.RoadwayName || '',
    detail: e.Description || '', start: iso(e.StartDate), end: iso(e.PlannedEndDate), severity: null, lat: Number(e.Latitude), lng: Number(e.Longitude),
  }));
}

const RELEVANT = /clos|lane|construct|road ?work|work zone|maint|detour|paving|bridge|utility|ramp|planned|special event|parade/i;

async function fetchAllRoads() {
  const out = [];
  const status = [];
  for (const [name, fn] of [['Alabama ALGO', alabama], ['Maryland CHART', maryland], ['DriveNC', northCarolina]]) {
    try { const r = await fn(); out.push(...r); status.push({ name, ok: true, items: r.length }); }
    catch (err) { status.push({ name, ok: false, error: err.message }); }
  }
  return { items: out.filter((r) => RELEVANT.test(`${r.type} ${r.title} ${r.detail}`)), status };
}

function roadsNear(items, loc, radiusMiles = 5) {
  return items
    .map((r) => ({ ...r, distanceMiles: Math.round(milesBetween(loc, r) * 10) / 10 }))
    .filter((r) => r.distanceMiles <= radiusMiles)
    .sort((a, b) => a.distanceMiles - b.distanceMiles)
    .slice(0, 10)
    .map(({ lat, lng, ...r }) => r);
}

module.exports = { fetchAllRoads, roadsNear };
