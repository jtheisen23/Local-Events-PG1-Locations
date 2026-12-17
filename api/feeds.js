// Custom calendar / news feeds added from the dashboard.
// GET (public) -> { feeds }  The daily refresh reads this.
// POST { op: 'add' | 'delete', item } with x-passcode -> { feeds }
const { load, update, checkPasscode, newId, clip } = require('../lib/store');
const TYPES = ['ics', 'tribe', 'localist', 'civicplus', 'simpleview', 'evrss', 'news'];

async function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = ''; for await (const c of req) { raw += c; if (raw.length > 20000) break; }
  try { return JSON.parse(raw || '{}'); } catch { return {}; }
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') { const { data } = await load(); return res.end(JSON.stringify({ feeds: data.feeds })); }
    if (req.method !== 'POST') { res.statusCode = 405; return res.end('{}'); }
    if (!checkPasscode(req)) { res.statusCode = 401; return res.end(JSON.stringify({ error: 'Wrong or missing passcode.' })); }
    const { op, item = {} } = await body(req);
    if (op === 'add') {
      if (!TYPES.includes(item.type)) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'Pick a feed type.' })); }
      if (!/^https:\/\/[^\s]+$/.test(item.url || '')) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'The feed address must start with https://' })); }
      const ids = Array.isArray(item.locations) ? item.locations.map((x) => clip(x, 80)).slice(0, 100) : [];
      if (!ids.length) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'Pick at least one store.' })); }
    }
    const data = await update((d) => {
      if (op === 'add') {
        d.feeds.push({ id: 'custom-' + newId(), name: clip(item.name, 80) || 'Custom feed', type: item.type, url: clip(item.url, 800), locations: item.locations.map((x) => clip(x, 80)).slice(0, 100), bigOnly: !!item.bigOnly, school: !!item.school, addedAt: new Date().toISOString() });
      } else if (op === 'delete') {
        d.feeds = d.feeds.filter((f) => f.id !== item.id);
      }
      return d;
    });
    res.end(JSON.stringify({ feeds: data.feeds }));
  } catch (err) {
    res.statusCode = 500; res.end(JSON.stringify({ error: 'Could not save. Try again.' }));
  }
};
