// Local news headlines from newspaper RSS / Atom feeds.
const UA = 'Mozilla/5.0 (compatible; local-events-dashboard/1.0)';

const decode = (s) => (s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#0*38;|&amp;/g, '&').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/&apos;|&#039;|&rsquo;|&lsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const tag = (x, n) => { const m = x.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`, 'i')); return m ? m[1] : ''; };

function parseFeed(xml) {
  const items = [];
  const blocks = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  const entries = blocks.length ? [] : [...xml.matchAll(/<entry[\s>]([\s\S]*?)<\/entry>/gi)].map((m) => m[1]);
  for (const b of blocks) {
    items.push({ title: decode(tag(b, 'title')), url: decode(tag(b, 'link')) || decode(tag(b, 'guid')), published: tag(b, 'pubDate') || tag(b, 'dc:date') });
  }
  for (const e of entries) {
    const href = (e.match(/<link[^>]*href=["']([^"']+)/i) || [])[1];
    items.push({ title: decode(tag(e, 'title')), url: href, published: tag(e, 'published') || tag(e, 'updated') });
  }
  return items
    .map((i) => ({ ...i, published: i.published ? new Date(decode(i.published)).toISOString?.() : null }))
    .filter((i) => i.title && /^https?:\/\//.test(i.url || ''));
}

async function fetchNews(feed, { maxAgeDays = 7, now = new Date() } = {}) {
  const res = await fetch(feed.url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml,application/atom+xml,text/xml,*/*' } });
  if (!res.ok) throw new Error(`${feed.name}: HTTP ${res.status}`);
  const xml = await res.text();
  if (!/<rss|<feed|<rdf/i.test(xml)) throw new Error(`${feed.name}: not a news feed`);
  const cutoff = now.getTime() - maxAgeDays * 86400000;
  return parseFeed(xml)
    .filter((i) => !i.published || new Date(i.published).getTime() >= cutoff)
    .map((i) => ({ ...i, source: feed.name }));
}

module.exports = { fetchNews, parseFeed };
