const test = require('node:test');
const assert = require('node:assert');
const { fetchEvents, geohash, milesBetween } = require('../lib/events');

test('geohash matches known value', () => {
  assert.strictEqual(geohash(57.64911, 10.40744, 11), 'u4pruydqqvj');
});

test('milesBetween is sane', () => {
  const d = milesBetween({ lat: 36.1627, lng: -86.7816 }, { lat: 35.9251, lng: -86.8689 });
  assert.ok(d > 16 && d < 18, String(d));
});

test('fetchEvents normalizes, dedupes and drops cancelled/far events', async () => {
  const ev = (id, name, date, extra = {}) => ({
    id, name, url: 'https://www.ticketmaster.com/e/' + id,
    dates: { start: { localDate: date, localTime: '19:30:00' }, status: { code: 'onsale' } },
    classifications: [{ segment: { name: 'Music' }, genre: { name: 'Rock' } }],
    priceRanges: [{ min: 40, max: 200 }],
    _embedded: { venues: [{ name: 'Bridgestone Arena', address: { line1: '501 Broadway' }, city: { name: 'Nashville' }, state: { stateCode: 'TN' }, location: { latitude: '36.159', longitude: '-86.778' } }] },
    ...extra,
  });
  const pages = [
    { _embedded: { events: [ev('1', 'Band A', '2026-12-20'), ev('2', 'Band A', '2026-12-20')] }, page: { totalPages: 2 } },
    { _embedded: { events: [
      ev('3', 'Gone', '2026-12-21', { dates: { start: { localDate: '2026-12-21' }, status: { code: 'cancelled' } } }),
      ev('4', 'Far', '2026-12-22', { _embedded: { venues: [{ name: 'X', location: { latitude: '40', longitude: '-80' } }] } }),
    ] }, page: { totalPages: 2 } },
  ];
  const calls = [];
  global.fetch = async (u) => { calls.push(String(u)); return { ok: true, status: 200, json: async () => pages[calls.length - 1] }; };
  const out = await fetchEvents({ apiKey: 'k', lat: 36.1627, lng: -86.7816, radiusMiles: 10, days: 30, now: new Date('2026-12-17T12:00:00Z') });
  assert.strictEqual(calls.length, 2);
  assert.match(calls[0], /geoPoint=dn6m/);
  assert.match(calls[0], /startDateTime=2026-12-17T00%3A00%3A00Z/);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].segment, 'Music');
  assert.strictEqual(out[0].venueAddress, '501 Broadway, Nashville, TN');
  assert.ok(out[0].distanceMiles < 1);
  assert.strictEqual(out[0].draw, 5);
});
