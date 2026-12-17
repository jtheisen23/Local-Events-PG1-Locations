// Marketing action tracker. Every request needs the team passcode (x-passcode header).
// GET -> { actions }   POST { op: 'add' | 'update' | 'delete', item } -> { actions }
const { load, update, checkPasscode, newId, clip } = require('../lib/store');
const STATUSES = ['planned', 'in progress', 'done', 'skipped'];

async function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = ''; for await (const c of req) { raw += c; if (raw.length > 20000) break; }
  try { return JSON.parse(raw || '{}'); } catch { return {}; }
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (!checkPasscode(req)) { res.statusCode = 401; return res.end(JSON.stringify({ error: 'Wrong or missing passcode.' })); }
  try {
    if (req.method === 'GET') { const { data } = await load(); return res.end(JSON.stringify({ actions: data.actions })); }
    if (req.method !== 'POST') { res.statusCode = 405; return res.end('{}'); }
    const { op, item = {} } = await body(req);
    const data = await update((d) => {
      if (op === 'add') {
        d.actions.push({
          id: newId(), locationId: clip(item.locationId, 80), locationName: clip(item.locationName, 120),
          date: clip(item.date, 10), kind: clip(item.kind, 40), title: clip(item.title, 300), action: clip(item.action, 500),
          url: /^https:\/\//.test(item.url || '') ? clip(item.url, 500) : '', status: 'planned', owner: clip(item.owner, 80), notes: clip(item.notes, 2000),
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        });
      } else if (op === 'update') {
        const a = d.actions.find((x) => x.id === item.id);
        if (a) {
          if (STATUSES.includes(item.status)) a.status = item.status;
          if ('owner' in item) a.owner = clip(item.owner, 80);
          if ('notes' in item) a.notes = clip(item.notes, 2000);
          a.updatedAt = new Date().toISOString();
        }
      } else if (op === 'delete') {
        d.actions = d.actions.filter((x) => x.id !== item.id);
      }
      d.actions = d.actions.slice(-2000);
      return d;
    });
    res.end(JSON.stringify({ actions: data.actions }));
  } catch (err) {
    res.statusCode = 500; res.end(JSON.stringify({ error: 'Could not save. Try again.' }));
  }
};
