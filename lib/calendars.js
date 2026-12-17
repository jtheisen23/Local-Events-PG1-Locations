// Readers for public city and tourism event calendars.
// Supported feed types:
//   ics      - iCalendar feeds (Google Calendar, CivicPlus, Trumba, Localist, etc.)
//   tribe    - WordPress "The Events Calendar" REST API (/wp-json/tribe/events/v1/events)
//   localist - Localist calendars (/api/2/events)
//   civicplus - CivicPlus city/county sites (calendar RSS)
//   simpleview - Simpleview tourism sites (/event/rss/)
//   evrss    - RSS feeds carrying ev:startdate (DNN event modules)
// Each reader returns normalized events like the Ticketmaster ones.

const UA = 'Mozilla/5.0 (compatible; local-events-dashboard/1.0)';

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const stripHtml = (s) => (s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#0*38;|&amp;/g, '&').replace(/&#(\d+);/g, (m, n) => (Number(n) < 65536 ? String.fromCharCode(Number(n)) : m)).replace(/&#0?39;|&apos;|&rsquo;|&lsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&#8211;|&ndash;/g, '–').replace(/&#8217;/g, "'").replace(/\s+/g, ' ').trim();

// ---------- categorizing ----------

const BIG = /festival|fest\b|fair\b|parade|fireworks|carnival|rodeo|marathon|half marathon|\b5k\b|10k|air show|airshow|jubilee|homecoming|tree lighting|light show|holiday lights|block party|street party|celebration|concert series|food truck rodeo|expo\b|tournament|championship|races?\b/i;
const MARKET = /christmas lights|holiday lights|light display|lights extravaganza|santa|hayride|tree lighting|new year|comedy|market|farmers|craft show|art walk|artwalk|first friday|second saturday|third thursday|gallery hop|bazaar|flea/i;
const MUSIC = /concert|live music|\blive at\b|tribute|symphony|band\b|jazz|bluegrass|orchestra|music/i;
const SPORTS = /game\b|vs\.?\s|baseball|football|basketball|soccer|hockey|softball|wrestling|tournament|golf/i;
const SMALL = /closed|closure|no school|swim|open gym|pickleball|clinic|adoption|vaccin|meeting|council|commission|board of|committee|hearing|workshop|class\b|storytime|story time|webinar|office closed|closed for|holiday closure|trash|recycling|budget|zoning|planning|support group|blood drive|seminar|training|registration deadline/i;

function categorize(name, desc) {
  const t = `${name} ${desc || ''}`;
  let segment = 'Community';
  if (MUSIC.test(name)) segment = 'Music';
  else if (SPORTS.test(name)) segment = 'Sports';
  let draw = 2;
  if (BIG.test(t)) draw = 4;
  else if (MARKET.test(t)) draw = 3;
  if (BIG.test(name)) draw = Math.max(draw, 4);
  if (/annual|\b\d{1,2}(st|nd|rd|th) annual/i.test(t) && draw >= 3) draw = 5;
  return { segment, draw, isNoise: SMALL.test(name) && !BIG.test(name) };
}

const SCHOOL_BIG = /no school|schools? closed|break|holiday|early dismissal|early release|half day|dismissal|graduation|commencement|homecoming|last day|first day|students return|teacher workday|workday|exam/i;
const SCHOOL_NOISE = /board|meeting|workshop|training|webinar|application|deadline|a day$|b day$|^[ab] day|orange day|marking period|grading|report card|parentvue|canvas/i;

function makeEvent({ id, name, url, date, time, venue, desc, source, school }) {
  let { segment, draw, isNoise } = categorize(name, desc);
  if (school) {
    segment = 'Schools';
    isNoise = SCHOOL_NOISE.test(name);
    draw = SCHOOL_BIG.test(name) ? 3 : /game|vs\.?\s|tournament|concert|festival|fair|night/i.test(name) ? 2 : 1;
  }
  if (isNoise) return null;
  return {
    id,
    name,
    url: url && /^https?:\/\//.test(url) ? url : null,
    date,
    time: time || null,
    dateTBA: false,
    status: null,
    segment,
    genre: null,
    venue: venue || null,
    venueAddress: null,
    distanceMiles: null,
    priceMin: null,
    priceMax: null,
    image: null,
    draw,
    source,
  };
}

// ---------- iCalendar ----------

function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
}
function unescapeIcs(v) {
  return (v || '').replace(/\\n/gi, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\').trim();
}

// Returns { date: 'YYYY-MM-DD', time: 'HH:MM:SS'|null, allDay, utc } in the feed's local wall time where possible.
function parseIcsDate(prop) {
  if (!prop) return null;
  const v = prop.value;
  const tzid = (prop.params.TZID || '').replace(/"/g, '');
  let m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null, allDay: true };
  m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  if (m[7] === 'Z') {
    // Convert UTC to the location's local time (passed in later); keep the instant.
    const inst = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
    return { instant: inst, allDay: false };
  }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}:${m[6]}`, allDay: false, tzid };
}

function localParts(instant, timeZone) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(instant).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
}

function parseIcs(text) {
  const lines = unfold(text).split('\n');
  const events = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === 'BEGIN:VEVENT') { cur = { props: {}, exdates: [] }; continue; }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const left = line.slice(0, idx), value = line.slice(idx + 1);
    const [name, ...paramParts] = left.split(';');
    const params = {};
    for (const p of paramParts) { const [k, v] = p.split('='); params[k.toUpperCase()] = v; }
    const key = name.toUpperCase();
    if (key === 'EXDATE') { for (const v of value.split(',')) cur.exdates.push(v.slice(0, 8)); continue; }
    if (!cur.props[key]) cur.props[key] = { value, params };
  }
  return events;
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// Expand a simple RRULE (DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY)
// into start dates (YYYY-MM-DD) inside [from, to]. Good enough for markets and recurring festivals.
function expandRrule(startDate, rule, from, to, exdates) {
  const r = Object.fromEntries(rule.split(';').map((p) => p.split('=')));
  const freq = r.FREQ, interval = Number(r.INTERVAL || 1), count = r.COUNT ? Number(r.COUNT) : Infinity;
  const until = r.UNTIL ? `${r.UNTIL.slice(0, 4)}-${r.UNTIL.slice(4, 6)}-${r.UNTIL.slice(6, 8)}` : null;
  const byday = r.BYDAY ? r.BYDAY.split(',') : null;
  const bymd = r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : null;
  const out = [];
  const start = new Date(startDate + 'T00:00:00Z');
  const ex = new Set(exdates || []);
  let n = 0;
  const push = (d) => {
    const s = ymd(d);
    if (s < startDate) return true;
    if (until && s > until) return false;
    if (n >= count) return false;
    n++;
    if (s >= from && s <= to && !ex.has(s.replace(/-/g, ''))) out.push(s);
    return s <= to;
  };
  const limit = 800;
  if (freq === 'DAILY') {
    for (let i = 0, d = new Date(start); i < limit; i++, d.setUTCDate(d.getUTCDate() + interval)) if (!push(d)) break;
  } else if (freq === 'WEEKLY') {
    const days = byday ? byday.map((x) => DAYS.indexOf(x.slice(-2))) : [start.getUTCDay()];
    const weekStart = new Date(start); weekStart.setUTCDate(start.getUTCDate() - start.getUTCDay());
    outer: for (let w = 0; w < limit; w++) {
      for (const dow of days.sort()) {
        const d = new Date(weekStart); d.setUTCDate(weekStart.getUTCDate() + w * 7 * interval + dow);
        if (ymd(d) < startDate) continue;
        if (!push(d)) break outer;
      }
    }
  } else if (freq === 'MONTHLY' || freq === 'YEARLY') {
    const step = freq === 'MONTHLY' ? interval : 12 * interval;
    outer2: for (let i = 0; i < limit / 4; i++) {
      const y = start.getUTCFullYear(), mo = start.getUTCMonth() + i * step;
      const cands = [];
      if (byday) {
        for (const b of byday) {
          const mm = b.match(/^([+-]?\d)?([A-Z]{2})$/); if (!mm) continue;
          const dow = DAYS.indexOf(mm[2]), ord = mm[1] ? Number(mm[1]) : 0;
          const first = new Date(Date.UTC(y, mo, 1)), last = new Date(Date.UTC(y, mo + 1, 0));
          const all = [];
          for (let d = new Date(first); d <= last; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() === dow) all.push(new Date(d));
          if (ord > 0 && all[ord - 1]) cands.push(all[ord - 1]);
          else if (ord < 0 && all[all.length + ord]) cands.push(all[all.length + ord]);
          else if (!ord) cands.push(...all);
        }
      } else {
        for (const md of bymd || [start.getUTCDate()]) {
          const d = new Date(Date.UTC(y, mo, md));
          if (d.getUTCMonth() === ((mo % 12) + 12) % 12) cands.push(d);
        }
      }
      cands.sort((a, b) => a - b);
      for (const d of cands) if (!push(d)) break outer2;
      if (ymd(new Date(Date.UTC(y, mo, 1))) > to) break;
    }
  } else {
    if (startDate >= from && startDate <= to) out.push(startDate);
  }
  return out;
}

function icsToEvents(text, feed, { from, to, timeZone }) {
  const out = [];
  for (const ve of parseIcs(text)) {
    const p = ve.props;
    const name = unescapeIcs(p.SUMMARY?.value);
    if (!name || /^cancel+ed/i.test(name)) continue;
    if ((p.STATUS?.value || '').toUpperCase() === 'CANCELLED') continue;
    let st = parseIcsDate(p.DTSTART);
    if (!st) continue;
    if (st.instant) st = { ...localParts(st.instant, timeZone), allDay: false };
    const en = parseIcsDate(p.DTEND);
    let endDate = en ? (en.instant ? localParts(en.instant, timeZone).date : en.date) : st.date;
    if (en && en.allDay) { const d = new Date(endDate + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); endDate = ymd(d); }
    const base = {
      name,
      url: unescapeIcs(p.URL?.value) || null,
      time: st.allDay ? null : st.time,
      venue: unescapeIcs(p.LOCATION?.value) || null,
      desc: unescapeIcs(p.DESCRIPTION?.value).slice(0, 400),
      source: feed.name,
      school: !!feed.school,
    };
    let dates;
    if (p.RRULE) dates = expandRrule(st.date, p.RRULE.value, from, to, ve.exdates);
    else {
      // Multi-day events (festivals) show on each day, capped at 10 days.
      dates = [];
      const d = new Date(st.date + 'T00:00:00Z');
      for (let i = 0; i < 10 && ymd(d) <= endDate; i++, d.setUTCDate(d.getUTCDate() + 1)) {
        const s = ymd(d); if (s >= from && s <= to) dates.push(s);
      }
      if (!dates.length && st.date >= from && st.date <= to) dates.push(st.date);
    }
    // School breaks: one entry on the first day in range, with the date span in the name.
    if (feed.school && dates.length > 1 && !p.RRULE) {
      const fmt = (x) => new Date(x + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      base.name = `${base.name} (${fmt(st.date)} – ${fmt(endDate)})`;
      dates = [dates[0]];
    }
    const uid = p.UID?.value || name;
    for (const date of dates) {
      const ev = makeEvent({ ...base, id: `${feed.id}:${uid}:${date}`, date });
      if (ev) out.push(ev);
    }
  }
  return out;
}

// ---------- WordPress "The Events Calendar" ----------

async function tribeEvents(feed, { from, to }) {
  const out = [];
  const base = feed.url.replace(/\/$/, '');
  for (let page = 1; page <= 10; page++) {
    const u = new URL(base.includes('/wp-json/') ? base : base + '/wp-json/tribe/events/v1/events');
    u.searchParams.set('start_date', from);
    u.searchParams.set('end_date', to + ' 23:59:59');
    u.searchParams.set('per_page', '50');
    u.searchParams.set('page', String(page));
    const res = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (res.status === 400 && page > 1) break; // past last page
    if (!res.ok) throw new Error(`${feed.name}: HTTP ${res.status}`);
    const json = await res.json();
    for (const e of json.events || []) {
      const [sd, stime] = (e.start_date || '').split(' ');
      const ed = (e.end_date || '').split(' ')[0] || sd;
      const days = [];
      const d = new Date(sd + 'T00:00:00Z');
      for (let i = 0; i < 10 && ymd(d) <= ed; i++, d.setUTCDate(d.getUTCDate() + 1)) { const s = ymd(d); if (s >= from && s <= to) days.push(s); }
      for (const date of days) {
        const ev = makeEvent({
          id: `${feed.id}:${e.id}:${date}`,
          name: stripHtml(e.title),
          url: e.url,
          date,
          time: e.all_day ? null : stime || null,
          venue: e.venue && !Array.isArray(e.venue) ? [e.venue.venue, e.venue.city].filter(Boolean).join(', ') : null,
          desc: stripHtml(e.description).slice(0, 400),
          source: feed.name,
          school: !!feed.school,
        });
        if (ev) {
          if (e.image?.url) ev.image = e.image.url;
          if (e.cost) ev.priceMin = Number(String(e.cost).replace(/[^\d.]/g, '')) || null;
          out.push(ev);
        }
      }
    }
    if (!json.next_rest_url) break;
  }
  return out;
}

// ---------- Localist ----------

async function localistEvents(feed, { from, to }) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const u = new URL(feed.url.replace(/\/$/, '') + (feed.url.includes('/api/2/events') ? '' : '/api/2/events'));
    u.searchParams.set('start', from);
    u.searchParams.set('end', to);
    u.searchParams.set('pp', '100');
    u.searchParams.set('page', String(page));
    const res = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${feed.name}: HTTP ${res.status}`);
    const json = await res.json();
    for (const { event: e } of json.events || []) {
      for (const inst of e.event_instances || []) {
        const i = inst.event_instance;
        const date = (i.start || '').slice(0, 10);
        if (!date || date < from || date > to) continue;
        const ev = makeEvent({
          id: `${feed.id}:${i.id}`,
          name: e.title,
          url: e.localist_url || e.url,
          date,
          time: i.all_day ? null : (i.start || '').slice(11, 19) || null,
          venue: e.location_name || null,
          desc: stripHtml(e.description_text || e.description).slice(0, 400),
          source: feed.name,
        });
        if (ev) { if (e.photo_url) ev.image = e.photo_url; out.push(ev); }
      }
    }
    if (page >= (json.page?.total || 1)) break;
  }
  return out;
}

// ---------- CivicPlus (most city/county government sites) ----------
// RSS at /RSSFeed.aspx?ModID=58&CID=All-calendar.xml with calendarEvent:* fields.

const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
function tag(item, name) {
  const m = item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m) return '';
  return m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '').trim();
}
function parseLongDate(s) {
  const m = (s || '').match(/([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/);
  if (!m || !MONTHS[m[1].toLowerCase()]) return null;
  return `${m[3]}-${pad(MONTHS[m[1].toLowerCase()])}-${pad(Number(m[2]))}`;
}
function parseClock(s) {
  const m = (s || '').match(/(\d{1,2}):(\d{2})\s*([AP])\.?M/i);
  if (!m) return null;
  let h = Number(m[1]) % 12; if (/p/i.test(m[3])) h += 12;
  return `${pad(h)}:${m[2]}:00`;
}

async function civicplusEvents(feed, { from, to }) {
  const url = /RSSFeed\.aspx/i.test(feed.url) ? feed.url : feed.url.replace(/\/$/, '') + '/RSSFeed.aspx?ModID=58&CID=All-calendar.xml';
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${feed.name}: HTTP ${res.status}`);
  const xml = await res.text();
  if (!/<rss|<channel/i.test(xml)) throw new Error(`${feed.name}: not an RSS feed`);
  const out = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const name = stripHtml(tag(item, 'title'));
    const desc = stripHtml(tag(item, 'description'));
    const datesStr = tag(item, 'calendarEvent:EventDates') || (desc.match(/Event date[s]?:\s*([^|]+?)(Event Time|Location|$)/i) || [])[1] || '';
    const timesStr = tag(item, 'calendarEvent:EventTimes') || (desc.match(/Event Time:\s*([^|]+?)(Location|$)/i) || [])[1] || '';
    const venue = stripHtml(tag(item, 'calendarEvent:Location')) || null;
    // Dates can be "December 18, 2026" or "December 18, 2026 - December 20, 2026".
    const parts = datesStr.split(/\s+-\s+/);
    const sd = parseLongDate(parts[0]);
    if (!sd) continue;
    const ed = parseLongDate(parts[1]) || sd;
    const d = new Date(sd + 'T00:00:00Z');
    for (let i = 0; i < 10 && ymd(d) <= ed; i++, d.setUTCDate(d.getUTCDate() + 1)) {
      const date = ymd(d);
      if (date < from || date > to) continue;
      const ev = makeEvent({ id: `${feed.id}:${tag(item, 'guid') || name}:${date}`, name, url: tag(item, 'link'), date, time: parseClock(timesStr), venue, desc, source: feed.name });
      if (ev) out.push(ev);
    }
  }
  return out;
}

// ---------- Simpleview tourism sites (/event/rss/) ----------
// Description starts with "MM/DD/YYYY", "MM/DD/YYYY to MM/DD/YYYY" or "Starting MM/DD/YYYY".

function mdy(s) { const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; }

async function simpleviewEvents(feed, { from, to }) {
  const res = await fetch(feed.url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${feed.name}: HTTP ${res.status}`);
  const xml = await res.text();
  if (!/<rss/i.test(xml)) throw new Error(`${feed.name}: not an RSS feed`);
  const out = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const name = stripHtml(tag(item, 'title'));
    const descHtml = tag(item, 'description');
    const desc = stripHtml(descHtml);
    const head = desc.slice(0, 60);
    const m = head.match(/(\d{2}\/\d{2}\/\d{4})(?:\s+to\s+(\d{2}\/\d{2}\/\d{4}))?/);
    if (!m) continue;
    const sd = mdy(m[1]), ed = m[2] ? mdy(m[2]) : sd;
    const cats = [...item.matchAll(/<category>([\s\S]*?)<\/category>/gi)].map((c) => stripHtml(c[1].replace(/<!\[CDATA\[|\]\]>/g, ''))).join(' ');
    const img = (descHtml.match(/src=['"]([^'"]+)/) || [])[1] || null;
    // Long-running exhibits and displays are not crowd events; show multi-day events only if 10 days or less.
    const span = (new Date(ed) - new Date(sd)) / 86400000;
    const d = new Date(Math.max(new Date(sd + 'T00:00:00Z'), new Date(from + 'T00:00:00Z')));
    const days = [];
    if (span <= 10) for (let i = 0; i < 11 && ymd(d) <= ed; i++, d.setUTCDate(d.getUTCDate() + 1)) { const s = ymd(d); if (s >= from && s <= to) days.push(s); }
    for (const date of days) {
      const ev = makeEvent({ id: `${feed.id}:${tag(item, 'guid') || name}:${date}`, name, url: tag(item, 'link'), date, time: null, venue: null, desc: `${cats} ${desc}`.slice(0, 500), source: feed.name });
      if (ev) { ev.image = img; out.push(ev); }
    }
  }
  return out;
}

// ---------- RSS with ev:startdate (DNN and other CMS event modules) ----------

async function evRssEvents(feed, { from, to }) {
  const res = await fetch(feed.url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${feed.name}: HTTP ${res.status}`);
  const xml = await res.text();
  const out = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const start = tag(item, 'ev:startdate');
    if (!start) continue;
    const date = start.slice(0, 10), time = start.length > 10 ? start.slice(11, 19) : null;
    if (date < from || date > to) continue;
    const name = stripHtml(tag(item, 'title'));
    const ev = makeEvent({ id: `${feed.id}:${tag(item, 'guid') || name}:${date}`, name, url: tag(item, 'link'), date, time, venue: stripHtml(tag(item, 'ev:location')) || null, desc: stripHtml(tag(item, 'description')).slice(0, 400), source: feed.name });
    if (ev) out.push(ev);
  }
  return out;
}

// ---------- entry point ----------

async function fetchFeed(feed, { days = 60, timeZone = 'America/New_York', now = new Date() } = {}) {
  const from = localParts(now, timeZone).date;
  const end = new Date(from + 'T00:00:00Z'); end.setUTCDate(end.getUTCDate() + days);
  const to = ymd(end);
  const opts = { from, to, timeZone };
  feed = { ...feed, url: feed.url.replace('{TODAY_MDY}', from.slice(5, 7) + from.slice(8, 10) + from.slice(0, 4)) };
  let events;
  if (feed.type === 'ics') {
    const res = await fetch(feed.url, { headers: { 'User-Agent': UA, Accept: 'text/calendar,*/*' } });
    if (!res.ok) throw new Error(`${feed.name}: HTTP ${res.status}`);
    const text = await res.text();
    if (!/BEGIN:VCALENDAR/.test(text)) throw new Error(`${feed.name}: not an iCalendar feed`);
    events = icsToEvents(text, feed, opts);
  } else if (feed.type === 'tribe') events = await tribeEvents(feed, opts);
  else if (feed.type === 'localist') events = await localistEvents(feed, opts);
  else if (feed.type === 'civicplus') events = await civicplusEvents(feed, opts);
  else if (feed.type === 'simpleview') events = await simpleviewEvents(feed, opts);
  else if (feed.type === 'evrss') events = await evRssEvents(feed, opts);
  else throw new Error(`Unknown feed type ${feed.type}`);
  if (feed.school) {
    // Districts often post a break as one entry per day: keep the first day and note the last.
    const byName = new Map();
    events.sort((a, b) => a.date.localeCompare(b.date));
    const kept = [];
    for (const e of events) {
      const k = e.name.toLowerCase();
      const first = byName.get(k);
      const gap = first ? (new Date(e.date) - new Date(first.last)) / 86400000 : Infinity;
      if (first && gap <= 4) { first.last = e.date; continue; }
      const rec = { ev: e, last: e.date }; byName.set(k, rec); kept.push(rec);
    }
    const fmt = (x) => new Date(x + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    events = kept.map((r) => (r.last !== r.ev.date ? { ...r.ev, name: `${r.ev.name} (through ${fmt(r.last)})` } : r.ev));
  }
  if (feed.bigOnly) events = events.filter((e) => e.draw >= 3 || e.segment !== 'Community');
  if (feed.exclude) {
    const re = new RegExp(feed.exclude, 'i');
    events = events.filter((e) => !re.test(e.name));
  }
  return events;
}

module.exports = { fetchFeed, parseIcs, icsToEvents, expandRrule, categorize, localParts };
