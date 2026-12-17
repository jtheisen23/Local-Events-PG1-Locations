#!/usr/bin/env node
// Prints the start of each URL's response, to check a feed's format.
const fs = require('fs');
const urls = fs.readFileSync(process.argv[2], 'utf8').split('\n').map((s) => s.replace(/#.*/, '').trim()).filter(Boolean);
(async () => {
  for (const u of urls) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; local-events-dashboard/1.0)' } });
      const t = await r.text();
      const i = t.search(/<item|BEGIN:VEVENT/i);
      console.log(`=== ${u} HTTP ${r.status} ${r.headers.get('content-type')} len=${t.length} vevents=${(t.match(/BEGIN:VEVENT/g) || []).length} items=${(t.match(/<item/gi) || []).length}`);
      console.log(t.slice(Math.max(0, i), Math.max(0, i) + 1400).replace(/\s+/g, ' '));
    } catch (e) { console.log(`=== ${u} ERROR ${e.message}`); }
  }
})();
