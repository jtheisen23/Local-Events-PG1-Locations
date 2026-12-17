const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

// In-memory stand-in for @vercel/blob
const mem = { body: null, etag: 0 };
const blobPath = require.resolve('@vercel/blob');
require.cache[blobPath] = { id: blobPath, filename: blobPath, loaded: true, exports: {
  get: async () => (mem.body == null ? null : { statusCode: 200, stream: new Response(mem.body).body, blob: { etag: String(mem.etag) } }),
  put: async (p, body, o) => { if (o.ifMatch && o.ifMatch !== String(mem.etag)) { const e = new Error('x'); e.name = 'BlobPreconditionFailedError'; throw e; } mem.body = body; mem.etag++; return {}; },
} };
process.env.TRACKER_PASSCODE = 'secret-1';
const tracker = require(path.join(__dirname, '../api/tracker.js'));
const feeds = require(path.join(__dirname, '../api/feeds.js'));

function call(handler, { method = 'GET', pass, body } = {}) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ status: this.statusCode, json: JSON.parse(b || '{}') }); } };
    handler({ method, headers: pass ? { 'x-passcode': pass } : {}, body }, res);
  });
}

test('tracker requires passcode', async () => {
  assert.strictEqual((await call(tracker, {})).status, 401);
  assert.strictEqual((await call(tracker, { pass: 'nope-1234' })).status, 401);
});

test('tracker add, update, delete', async () => {
  let r = await call(tracker, { method: 'POST', pass: 'secret-1', body: { op: 'add', item: { locationId: 'x', locationName: 'Store', date: '2026-12-20', kind: 'Catering lead', title: 'Tournament', url: 'javascript:alert(1)' } } });
  assert.strictEqual(r.status, 200);
  const a = r.json.actions[0];
  assert.strictEqual(a.url, '');
  r = await call(tracker, { method: 'POST', pass: 'secret-1', body: { op: 'update', item: { id: a.id, status: 'done', owner: 'Sam' } } });
  assert.strictEqual(r.json.actions[0].status, 'done');
  r = await call(tracker, { method: 'POST', pass: 'secret-1', body: { op: 'delete', item: { id: a.id } } });
  assert.strictEqual(r.json.actions.length, 0);
});

test('feeds: public read, protected add, validation', async () => {
  assert.strictEqual((await call(feeds, {})).status, 200);
  assert.strictEqual((await call(feeds, { method: 'POST', body: { op: 'add', item: {} } })).status, 401);
  assert.strictEqual((await call(feeds, { method: 'POST', pass: 'secret-1', body: { op: 'add', item: { type: 'ics', url: 'http://x', locations: ['a'] } } })).status, 400);
  const r = await call(feeds, { method: 'POST', pass: 'secret-1', body: { op: 'add', item: { name: 'Chamber', type: 'ics', url: 'https://x.org/cal.ics', locations: ['a'] } } });
  assert.strictEqual(r.json.feeds.length, 1);
  assert.match(r.json.feeds[0].id, /^custom-/);
});
