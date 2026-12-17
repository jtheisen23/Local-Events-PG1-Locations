// Live search for any address: GET /api/events?address=...&radius=10&days=30
// Results are cached at the edge for 6 hours.
const { geocode, fetchEvents } = require('../lib/events');

module.exports = async (req, res) => {
  const q = req.query || {};
  const address = String(q.address || '').trim();
  const radius = Math.min(Math.max(Number(q.radius) || 10, 1), 50);
  const days = Math.min(Math.max(Number(q.days) || 30, 1), 120);
  res.setHeader('Content-Type', 'application/json');
  if (!address || address.length > 200) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: 'Enter an address.' }));
  }
  try {
    const geo = await geocode(address);
    if (!geo) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ error: `Couldn't find "${address}". Try adding a city and state.` }));
    }
    const events = await fetchEvents({ apiKey: process.env.TICKETMASTER_API_KEY, lat: geo.lat, lng: geo.lng, radiusMiles: radius, days });
    res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=86400');
    res.end(JSON.stringify({ address, matchedAddress: geo.matched, lat: geo.lat, lng: geo.lng, radiusMiles: radius, days, generatedAt: new Date().toISOString(), events }));
  } catch (err) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: err.message.startsWith('Missing') ? 'The server has no Ticketmaster key set.' : 'Event lookup failed. Try again shortly.' }));
  }
};
