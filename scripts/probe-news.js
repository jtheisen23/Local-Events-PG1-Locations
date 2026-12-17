#!/usr/bin/env node
// Checks candidate newspaper sites for RSS feeds. Usage: node scripts/probe-news.js file
const fs = require('fs');
const { fetchNews } = require('../lib/news');
const lines = fs.readFileSync(process.argv[2], 'utf8').split('\n').map((s) => s.replace(/#.*/, '').trim()).filter(Boolean);
(async () => {
  const out = [];
  const q = [...lines];
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (q.length) {
      const d = q.shift();
      const host = d.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      const cands = /^https?:/.test(d) ? [d] : [
        `https://www.${host}/search/?f=rss&t=article&c=news/local&l=50&s=start_time&sd=desc`,
        `https://www.${host}/feed/`, `https://${host}/feed/`, `https://www.${host}/rss`, `https://www.${host}/feed`,
      ];
      let hit = null;
      for (const u of cands) {
        try {
          const o = global.fetch; global.fetch = (x, y = {}) => o(x, { ...y, signal: AbortSignal.timeout(15000) });
          const items = await fetchNews({ name: d, url: u }).finally(() => { global.fetch = o; });
          if (items.length) { hit = { u, n: items.length, s: items.slice(0, 2).map((i) => i.title.slice(0, 60)) }; break; }
        } catch {}
      }
      out.push(hit ? `FOUND ${d} ${hit.u} n=${hit.n} :: ${hit.s.join(' | ')}` : `NONE  ${d}`);
    }
  }));
  out.sort().forEach((l) => console.log(l));
})();
