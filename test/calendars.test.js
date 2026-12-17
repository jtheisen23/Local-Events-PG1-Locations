const test = require('node:test');
const assert = require('node:assert');
const { icsToEvents, expandRrule, categorize } = require('../lib/calendars');

test('weekly market rule expands inside the window', () => {
  const d = expandRrule('2026-11-07', 'FREQ=WEEKLY;BYDAY=SA', '2026-12-17', '2026-12-31', ['20261226']);
  assert.deepStrictEqual(d, ['2026-12-19']);
});

test('monthly second-Saturday rule', () => {
  assert.deepStrictEqual(expandRrule('2026-01-10', 'FREQ=MONTHLY;BYDAY=2SA', '2026-12-01', '2027-01-31'), ['2026-12-12', '2027-01-09']);
});

test('ics parsing: multi-day festival, UTC times, noise filtered', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:a', 'DTSTART;VALUE=DATE:20261218', 'DTEND;VALUE=DATE:20261221', 'SUMMARY:Winter Lights Festival', 'LOCATION:Main St\\, Downtown', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:b', 'DTSTART:20261219T000000Z', 'SUMMARY:Holiday Concert', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:c', 'DTSTART:20261218T140000Z', 'SUMMARY:City Council Meeting', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const evs = icsToEvents(ics, { id: 'f', name: 'Test' }, { from: '2026-12-17', to: '2027-02-15', timeZone: 'America/New_York' });
  assert.deepStrictEqual(evs.map((e) => `${e.date} ${e.name}`), ['2026-12-18 Winter Lights Festival', '2026-12-19 Winter Lights Festival', '2026-12-20 Winter Lights Festival', '2026-12-18 Holiday Concert']);
  assert.strictEqual(evs[0].venue, 'Main St, Downtown');
  assert.strictEqual(evs[3].time, '19:00:00'); // 00:00Z = 7 PM Eastern the day before
  assert.strictEqual(evs[0].draw, 4);
});

test('categorize', () => {
  assert.ok(categorize('Town Offices Closed').isNoise);
  assert.strictEqual(categorize('Saturday Farmers Market').draw, 3);
});

test('school breaks collapse to one entry and admin items drop', () => {
  const ics = ['BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:w', 'DTSTART;VALUE=DATE:20261221', 'DTEND;VALUE=DATE:20270102', 'SUMMARY:Winter Break', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:b', 'DTSTART;VALUE=DATE:20261218', 'SUMMARY:Board of Education Meeting', 'END:VEVENT',
    'END:VCALENDAR'].join('\n');
  const evs = icsToEvents(ics, { id: 's', name: 'Schools', school: true }, { from: '2026-12-17', to: '2027-02-15', timeZone: 'America/New_York' });
  assert.strictEqual(evs.length, 1);
  assert.strictEqual(evs[0].name, 'Winter Break (Dec 21 – Jan 1)');
  assert.strictEqual(evs[0].segment, 'Schools');
  assert.strictEqual(evs[0].draw, 3);
});
