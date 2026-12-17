// 7-day forecast from the National Weather Service (api.weather.gov, free, no key).
const UA = 'local-events-dashboard/1.0 (github.com/jtheisen23/Local-Events-PG1-Locations)';

async function nwsGet(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/geo+json' } });
    if (res.ok) return res.json();
    if (res.status < 500) throw new Error(`NWS ${res.status}`);
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
  throw new Error('NWS unavailable');
}

// Returns { forecastUrl } for a point; cache it, it rarely changes.
async function nwsPoint(lat, lng) {
  const j = await nwsGet(`https://api.weather.gov/points/${lat.toFixed(4)},${lng.toFixed(4)}`);
  return { forecastUrl: j.properties.forecast };
}

// One entry per day: { date, high, low, summary, precip }
async function forecast(forecastUrl) {
  const j = await nwsGet(forecastUrl);
  const days = new Map();
  for (const p of j.properties.periods || []) {
    const date = p.startTime.slice(0, 10);
    const d = days.get(date) || { date, high: null, low: null, summary: null, precip: null };
    const pop = p.probabilityOfPrecipitation?.value ?? null;
    if (p.isDaytime) { d.high = p.temperature; d.summary = p.shortForecast; }
    else { d.low = p.temperature; if (!d.summary) d.summary = p.shortForecast; }
    if (pop != null) d.precip = Math.max(d.precip ?? 0, pop);
    days.set(date, d);
  }
  return [...days.values()].slice(0, 7);
}

module.exports = { nwsPoint, forecast };
