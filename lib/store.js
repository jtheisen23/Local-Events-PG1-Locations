// Small JSON store in a private Vercel Blob: { actions: [], feeds: [] }.
const { get, put } = require('@vercel/blob');
const crypto = require('crypto');

const PATH = 'tracker.json';
const EMPTY = { actions: [], feeds: [] };

async function load() {
  const r = await get(PATH, { access: 'private', useCache: false }).catch((e) => (e && e.name === 'BlobNotFoundError' ? null : Promise.reject(e)));
  if (!r || r.statusCode !== 200) return { data: { ...EMPTY }, etag: null };
  const text = await new Response(r.stream).text();
  return { data: { ...EMPTY, ...JSON.parse(text) }, etag: r.blob.etag };
}

async function save(data, etag) {
  return put(PATH, JSON.stringify(data), { access: 'private', contentType: 'application/json', allowOverwrite: true, addRandomSuffix: false, ...(etag ? { ifMatch: etag } : {}) });
}

// Read-modify-write with a retry if someone else saved in between.
async function update(fn) {
  for (let i = 0; i < 4; i++) {
    const { data, etag } = await load();
    const next = fn(data) || data;
    try { await save(next, etag); return next; }
    catch (e) { if (!/Precondition/i.test(e && e.name)) throw e; }
  }
  throw new Error('Too many concurrent edits, try again.');
}

function checkPasscode(req) {
  const want = process.env.TRACKER_PASSCODE || '';
  const got = String(req.headers['x-passcode'] || '');
  if (!want || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const newId = () => crypto.randomBytes(6).toString('hex');
const clip = (v, n) => (v == null ? '' : String(v).slice(0, n));

module.exports = { load, update, checkPasscode, newId, clip };
