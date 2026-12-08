#!/usr/bin/env node
'use strict';
// זולמטר – שרת השוואת מחירים. ללא תלויות חיצוניות: מספיק Node.js 18+.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');
const { STORES, searchStore, searchGoogleShopping, diag } = require('./lib/sources');
const { toEnglish, getRates, toILS } = require('./lib/services');
const { checkMany } = require('./lib/shipping');

if (typeof fetch !== 'function') {
  console.error('\n  ✖ נדרשת גרסת Node.js 18 ומעלה. הורד מ: https://nodejs.org\n');
  process.exit(1);
}

const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const cache = new Map(); // query -> {t, data}
const CACHE_MS = 15 * 60e3;

async function doSearch(rawQ, storeKeys) {
  const q = rawQ.trim().slice(0, 120);
  const key = q.toLowerCase() + '|' + storeKeys.join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < CACHE_MS) return { ...hit.data, cached: true };

  const [tr, rates] = await Promise.all([toEnglish(q), getRates()]);
  const en = tr.text;

  let shopping = [];
  try {
    shopping = await searchGoogleShopping(en);
  } catch {
    /* optional source */
  }

  const results = await Promise.all(
    storeKeys.map((k) =>
      searchStore(k, en, shopping.filter((s) => s.storeKey === k)).catch((e) => ({
        storeKey: k,
        store: STORES[k].name,
        ok: false,
        count: 0,
        items: [],
        error: e.message,
        searchUrl: STORES[k].searchUrl(en),
      }))
    )
  );

  const items = results
    .flatMap((r) => r.items || [])
    .map((it) => ({ ...it, priceILS: toILS(it.price, it.currency, rates.rates) }));
  // Shipping to Israel: check the product pages of the cheapest items (limit keeps the search fast).
  // Per store: the 3 cheapest priced items, so every store gets checked.
  const PER_STORE = 3;
  const perStore = {};
  for (const it of items.filter((i) => i.priceILS != null).sort((a, b) => a.priceILS - b.priceILS)) {
    perStore[it.storeKey] = perStore[it.storeKey] || [];
    if (perStore[it.storeKey].length < PER_STORE) perStore[it.storeKey].push(it);
  }
  const toCheck = Object.values(perStore).flat();
  await checkMany(toCheck, rates.rates, 4).catch(() => {});
  for (const it of items) {
    it.shipsIL = it.shipsIL ?? null;
    it.shippingILS = it.shippingILS ?? null;
    it.shippingText = it.shippingText || '';
    it.totalILS = it.priceILS != null && it.shippingILS != null ? Math.round((it.priceILS + it.shippingILS) * 100) / 100 : it.priceILS;
  }
  const sortKey = (it) => (it.totalILS != null ? it.totalILS : Infinity);
  items.sort((a, b) => sortKey(a) - sortKey(b));

  const data = {
    query: q,
    english: en,
    translated: tr.translated,
    rates: { USD: rates.rates.ILS / rates.rates.USD, EUR: rates.rates.ILS / rates.rates.EUR, GBP: rates.rates.ILS / rates.rates.GBP, live: rates.live, updated: rates.updated },
    sources: results.map(({ items, ...r }) => r),
    items,
    at: new Date().toISOString(),
  };
  if (items.length) cache.set(key, { t: Date.now(), data });
  return data;
}

function summarize(data) {
  return {
    query: data.query,
    english: data.english,
    rates: data.rates,
    serpapi: !!process.env.SERPAPI_KEY,
    diag,
    stores: data.sources.map((s) => {
      const priced = data.items.filter((i) => i.storeKey === s.storeKey && i.priceILS != null);
      const best = priced[0];
      return {
        store: s.store,
        ok: s.ok,
        results: s.count,
        withPrice: priced.length,
        via: s.methods,
        reason: s.reason,
        cheapest: best ? { title: best.title, price: `${best.price} ${best.currency}`, ils: best.priceILS, shipsIL: best.shipsIL, shippingILS: best.shippingILS, shippingText: best.shippingText, totalILS: best.totalILS, url: best.url } : null,
        error: s.error,
        ms: s.ms,
      };
    }),
  };
}

function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/search') {
      const q = (url.searchParams.get('q') || '').trim();
      if (!q) return send(res, 400, { error: 'חסרה מילת חיפוש' });
      const wanted = (url.searchParams.get('stores') || '').split(',').filter((k) => STORES[k]);
      const data = await doSearch(q, wanted.length ? wanted : Object.keys(STORES));
      return send(res, 200, data, undefined, { 'Cache-Control': 'no-store' });
    }
    if (url.pathname === '/api/rates') {
      const r = await getRates();
      return send(res, 200, { USD: r.rates.ILS, EUR: r.rates.ILS / r.rates.EUR, GBP: r.rates.ILS / r.rates.GBP, live: r.live, updated: r.updated });
    }
    if (url.pathname === '/api/translate') {
      return send(res, 200, await toEnglish(url.searchParams.get('q') || ''));
    }
    if (url.pathname === '/api/health') return send(res, 200, { ok: true, stores: Object.keys(STORES) });
    if (url.pathname === '/api/selftest') {
      const q = url.searchParams.get('q') || 'Shure SM58';
      cache.clear();
      return send(res, 200, summarize(await doSearch(q, Object.keys(STORES))));
    }

    // Static files
    let p = decodeURIComponent(url.pathname);
    if (p === '/') p = '/index.html';
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'forbidden', 'text/plain');
    fs.readFile(file, (err, buf) => {
      if (err) {
        // SPA fallback
        return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, b2) =>
          e2 ? send(res, 404, 'not found', 'text/plain') : send(res, 200, b2, MIME['.html'])
        );
      }
      const ext = path.extname(file);
      const extra = { 'Cache-Control': ext === '.html' || p === '/sw.js' ? 'no-cache' : 'public, max-age=3600' };
      if (p === '/sw.js') extra['Service-Worker-Allowed'] = '/';
      send(res, 200, buf, MIME[ext] || 'application/octet-stream', extra);
    });
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'שגיאת שרת', detail: e.message });
  }
});

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

function openBrowser(u) {
  if (process.env.NO_OPEN || process.env.RENDER || process.env.PORT_FIXED) return;
  const cmd = process.platform === 'win32' ? `start "" "${u}"` : process.platform === 'darwin' ? `open "${u}"` : `xdg-open "${u}"`;
  exec(cmd, () => {});
}

function listen(port, triesLeft = 10) {
  server.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && triesLeft > 0 && !process.env.PORT) return listen(port + 1, triesLeft - 1);
    console.error('לא ניתן להפעיל את השרת:', e.message);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0', () => {
    const local = `http://localhost:${port}`;
    console.log('\n  ✔ זולמטר פועל!');
    console.log(`  • במחשב:   ${local}`);
    for (const ip of lanAddresses()) console.log(`  • בטלפון (באותה רשת Wi‑Fi):  http://${ip}:${port}`);
    console.log('  לעצירה: Ctrl+C\n');
    getRates().catch(() => {});
    openBrowser(local);
    if (process.env.STARTUP_SELFTEST) {
      // ערכים מופרדים ב-| מורצים one-by-one, למשל: "Sony WH-1000XM5|Shure SM58"
      const qs = process.env.STARTUP_SELFTEST === '1' ? ['Sony WH-1000XM5'] : process.env.STARTUP_SELFTEST.split('|').map((x) => x.trim()).filter(Boolean);
      (async () => {
        for (const q of qs) {
          try {
            cache.clear();
            console.log('[selftest] ' + JSON.stringify(summarize(await doSearch(q, Object.keys(STORES)))));
          } catch (e) {
            console.log('[selftest] failed for ' + q + ': ' + e.message);
          }
        }
      })();
    }
  });
}

if (require.main === module) listen(Number(process.env.PORT) || 3000);
module.exports = { server, doSearch };
