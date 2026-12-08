'use strict';
// Store adapters. Each store is searched two ways in parallel:
//   1) "direct"  - the store's own search page, parsed (works well for eBay & Thomann, sometimes for the others)
//   2) "engines" - site-targeted queries through DuckDuckGo + Bing (+ Google Shopping when SERPAPI_KEY is set),
//                  which keeps working when the store blocks automated requests.
// Results are merged, de-duplicated and filtered for relevance. A failing source never breaks the others.

const U = require('./util');

// Diagnostics: what each raw request returned (used by /api/selftest).
const diag = {};
const pageTitle = (h) => { const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(h || ''); return m ? U.stripTags(m[1]).slice(0, 80) : ''; };
function dump(name, html) {
  if (!process.env.DEBUG_DUMP || !html) return;
  const clean = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<svg[\s\S]*?<\/svg>/gi, '<svg/>').replace(/\s+/g, ' ');
  const picks = [];
  const around = (re, len = 2500, n = 1) => { let m; const r = new RegExp(re.source, 'gi'); let c = 0; while ((m = r.exec(clean)) && c++ < n) picks.push(clean.slice(Math.max(0, m.index - 300), m.index + len)); };
  if (name === 'amazon') around(/data-component-type="s-search-result"/, 4500, 2);
  if (name === 'thomann') {
    const bi = clean.indexOf("tho.bootstrapModule('search.index'");
    const seg = bi >= 0 ? clean.slice(bi, bi + 400000) : clean;
    const keys = [...new Set((seg.match(/"[A-Za-z_]{2,40}"\s*:/g) || []).map((k) => k.replace(/[":\s]/g, '')))];
    picks.push('KEYS:' + keys.join(','));
    const pi = seg.search(/"(?:articleNo|sku|artNo|productId)"/);
    if (pi >= 0) picks.push('PRODUCT:' + seg.slice(Math.max(0, pi - 200), pi + 1200));
  }
  if (name === 'aliexpress') { around(/1005\d{10}/, 2000, 2); picks.push('KEYS:' + (clean.match(/"[a-zA-Z_]*(?:rice|itle|roductId|temId)[a-zA-Z_]*"/g) || []).slice(0, 80).join(',')); picks.push('HEAD:' + clean.slice(0, 1500)); }
  if (name === 'temu') picks.push(clean.slice(0, 3000));
  if (name === 'bing') around(/class="b_algo"/, 2200, 3);
  if (name === 'ebay') picks.push(clean.slice(0, 1500));
  picks.forEach((t, i) => { for (let k = 0; k < t.length; k += 3000) console.log(`[dump:${name}:${i}:${k / 3000}] ` + t.slice(k, k + 3000)); });
}
function note(key, info) { diag[key] = { ...info, at: new Date().toISOString() }; }

const STORES = {
  aliexpress: {
    name: 'AliExpress',
    domain: 'aliexpress.com',
    defaultCurrency: 'USD',
    productRe: /aliexpress\.[a-z.]+\/item\/(\d+)/i,
    canonical: (u) => {
      const m = /\/item\/(\d+)/.exec(u);
      return m ? `https://www.aliexpress.com/item/${m[1]}.html` : u;
    },
    searchUrl: (q) => `https://www.aliexpress.com/wholesale?SearchText=${encodeURIComponent(q)}`,
  },
  amazon: {
    name: 'Amazon',
    domain: 'amazon.com',
    defaultCurrency: 'USD',
    productRe: /amazon\.[a-z.]+\/(?:[^/]+\/)?(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i,
    canonical: (u) => {
      const m = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i.exec(u);
      return m ? `https://www.amazon.com/dp/${m[1]}` : u;
    },
    searchUrl: (q) => `https://www.amazon.com/s?k=${encodeURIComponent(q)}`,
  },
  thomann: {
    name: 'Thomann',
    domain: 'thomann.de',
    altDomains: ['thomannmusic.com', 'thomann.co.uk'],
    defaultCurrency: 'EUR',
    productRe: /thomann(?:music)?\.[a-z.]+\/(?:[a-z]{2,4}\/)?[a-z0-9_\-]+\.htm(?:[?#]|$)/i,
    canonical: (u) => u.split('?')[0].split('#')[0],
    searchUrl: (q) => `https://www.thomann.de/intl/search_dir.html?sw=${encodeURIComponent(q)}`,
  },
  ebay: {
    name: 'eBay',
    domain: 'ebay.com',
    defaultCurrency: 'USD',
    productRe: /ebay\.[a-z.]+\/itm\/(?:[^/?]+\/)?(\d{9,})/i,
    canonical: (u) => {
      const m = /\/itm\/(?:[^/?]+\/)?(\d{9,})/.exec(u);
      return m ? `https://www.ebay.com/itm/${m[1]}` : u;
    },
    searchUrl: (q) => `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q)}`,
  },
  temu: {
    name: 'Temu',
    domain: 'temu.com',
    defaultCurrency: 'USD',
    productRe: /temu\.com\/(?:[a-z]{2}\/)?[^?#]*-g-(\d+)\.html/i,
    canonical: (u) => u.split('?')[0],
    searchUrl: (q) => `https://www.temu.com/search_result.html?search_key=${encodeURIComponent(q)}`,
  },
};

// ======================= DIRECT ADAPTERS =======================

// Split html into chunks, each starting at a match of re (global regex). The chunk also includes
// up to 400 chars before the match so attributes on the same tag (e.g. data-asin) are kept.
function splitAt(html, re) {
  const idx = [];
  let m;
  re.lastIndex = 0;
  while ((m = re.exec(html))) idx.push(m.index);
  return idx.map((start, i) => {
    const tagStart = html.lastIndexOf('<', start);
    return html.slice(Math.max(0, tagStart), idx[i + 1] !== undefined ? html.lastIndexOf('<', idx[i + 1]) : undefined);
  });
}

function parseEbay(html) {
  const out = [];
  const base = 'https://www.ebay.com/';
  const blocks = html.split(/<li\b[^>]*class="[^"]*\bs-(?:item|card)\b[^"]*"[^>]*>/i).slice(1);
  for (const b of blocks) {
    const link = /href="(https?:\/\/(?:www\.)?ebay\.[a-z.]+\/itm\/[^"]+)"/i.exec(b);
    if (!link) continue;
    const titleM =
      /class="[^"]*\bs-(?:item|card)__title\b[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span|h3)>/i.exec(b) ||
      /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(b);
    let title = titleM ? U.stripTags(titleM[1]) : '';
    title = title.replace(/^(New Listing|NEW LISTING|Sponsored)\s*/i, '').replace(/Opens in a new window or tab$/i, '').trim();
    if (!title || /^Shop on eBay$/i.test(title)) continue;
    const priceM = /class="[^"]*\bs-(?:item|card)__price\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(b);
    const price = U.firstPrice(priceM ? U.stripTags(priceM[1]) : U.stripTags(b.slice(0, 4000)));
    out.push({
      title,
      url: STORES.ebay.canonical(U.decodeEntities(link[1])),
      price: price ? price.value : null,
      currency: price ? price.currency : null,
      image: U.firstImg(b, base),
    });
  }
  if (!out.length) {
    return U.extractByAnchors(html, { hrefRe: STORES.ebay.productRe, base, cleanUrl: STORES.ebay.canonical });
  }
  return out;
}

function parseAmazon(html) {
  const out = [];
  const base = 'https://www.amazon.com/';
  const parts = splitAt(html, /<div\b[^>]*data-component-type="s-search-result"/gi);
  for (const b of parts) {
    const asin = /data-asin="([A-Z0-9]{10})"/i.exec(b);
    if (!asin) continue;
    const h2 = /<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(b);
    let title = h2 ? U.stripTags(h2[1]) : '';
    const aria = /<h2\b[^>]*aria-label="([^"]+)"/i.exec(b);
    if (aria && aria[1].length > title.length) title = U.decodeEntities(aria[1]).replace(/^Sponsored Ad - /i, '');
    if (!title) continue;
    const off = /<span class="a-offscreen">([^<]+)<\/span>/i.exec(b);
    const price = U.firstPrice(off ? U.decodeEntities(off[1]) : '');
    const img = /<img\b[^>]*class="[^"]*s-image[^"]*"[^>]*>/i.exec(b);
    out.push({
      title,
      url: `https://www.amazon.com/dp/${asin[1]}`,
      price: price ? price.value : null,
      currency: price ? price.currency : null,
      image: img ? U.attr(img[0], 'src') : '',
    });
  }
  return out;
}

// Thomann search pages embed their product list as JSON in tho.bootstrapModule('search.index', [...]).
// Each article has manufacturer, model, relativeLink and a nested price object.
function thomannBootstrap(html) {
  const i = html.indexOf("tho.bootstrapModule('search.index'");
  if (i < 0) return [];
  const start = html.indexOf('[', i);
  if (start < 0) return [];
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let k = start; k < html.length; k++) {
    const c = html[k];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) { end = k; break; } }
  }
  if (end < 0) return [];
  let data;
  try { data = JSON.parse(html.slice(start, end + 1)); } catch { return []; }
  const out = [];
  const seen = new Set();
  const findPrice = (o, d = 0) => {
    if (!o || typeof o !== 'object' || d > 3) return null;
    for (const key of ['rawPrice', 'price']) {
      if (typeof o[key] === 'number' && o[key] > 0) return { value: o[key], currency: 'EUR' };
      if (typeof o[key] === 'string') { const p = U.firstPrice(o[key]); if (p) return p; }
    }
    for (const v of Object.values(o)) { const r = findPrice(v, d + 1); if (r) return r; }
    return null;
  };
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (typeof n.relativeLink === 'string' && (n.model || n.manufacturer)) {
      const url = U.absUrl(n.relativeLink, 'https://www.thomann.de/intl/');
      if (url && !seen.has(url) && STORES.thomann.productRe.test(url)) {
        seen.add(url);
        const mname = typeof n.manufacturer === 'string' ? n.manufacturer : n.manufacturer && n.manufacturer.name;
        const title = U.decodeEntities([mname, n.model].filter(Boolean).join(' ').trim());
        const price = findPrice(n.price) || findPrice(n);
        out.push({ title, url: url.split('?')[0], price: price ? price.value : null, currency: price ? 'EUR' : null, image: '' });
      }
    }
    for (const v of Object.values(n)) walk(v);
  };
  walk(data);
  return out.filter((p) => p.title);
}

function parseThomann(html) {
  const fromJson = thomannBootstrap(html);
  if (fromJson.length) return fromJson;
  const base = 'https://www.thomann.de/intl/';
  const ld = U.extractJsonLd(html, base).filter((p) => STORES.thomann.productRe.test(p.url));
  const anchors = U.extractByAnchors(html, {
    hrefRe: /(?:^|\/)[a-z0-9_\-]+\.htm(?:[?#]|$)/i,
    base,
    window: 2500,
    cleanUrl: STORES.thomann.canonical,
  }).filter((p) => STORES.thomann.productRe.test(p.url) && !/search_dir|\/cat_|basket|wishlist|compare/i.test(p.url));
  return mergeLists(ld, anchors).map((p) => ({ ...p, currency: p.currency || (p.price ? 'EUR' : null) }));
}

// AliExpress & Temu render with JavaScript, but the first HTML usually embeds the data as JSON.
function parseEmbedded(html, { idRe, titleRes, priceRes, imgRe, makeUrl, defaultCurrency }) {
  const out = [];
  const seen = new Set();
  const hits = [];
  let m;
  idRe.lastIndex = 0;
  while ((m = idRe.exec(html))) hits.push({ id: m[1], at: m.index });
  for (let i = 0; i < hits.length; i++) {
    const { id, at } = hits[i];
    if (seen.has(id)) continue;
    // Look at the data between this product id and the next one (fields usually follow the id);
    // if the title isn't there, try the chunk before the id.
    const nextAt = hits[i + 1] ? hits[i + 1].at : at + 4000;
    const prevAt = hits[i - 1] ? hits[i - 1].at : Math.max(0, at - 2500);
    const fwd = html.slice(at, Math.min(nextAt, at + 5000));
    const back = html.slice(Math.max(prevAt, at - 2500), at);
    const win = titleRes.some((re) => re.test(fwd)) ? fwd : back + fwd;
    let title = '';
    for (const re of titleRes) {
      const t = re.exec(win);
      if (t) {
        title = U.decodeEntities(U.unescapeJsonString(t[1]));
        break;
      }
    }
    if (!title) continue;
    let price = null;
    for (const re of priceRes) {
      const p = re.exec(win);
      if (!p) continue;
      if (p.groups && p.groups.num) {
        price = { value: parseFloat(p.groups.num) / (p.groups.cents ? 100 : 1), currency: p.groups.cur || defaultCurrency };
      } else {
        price = U.firstPrice(U.unescapeJsonString(p[1]));
      }
      if (price) break;
    }
    const img = imgRe && imgRe.exec(win);
    seen.add(id);
    out.push({
      title,
      url: makeUrl(id),
      price: price ? price.value : null,
      currency: price ? price.currency : null,
      image: img ? U.absUrl(U.unescapeJsonString(img[1]), 'https://www.aliexpress.com/') : '',
    });
  }
  return out;
}

function parseAliExpress(html) {
  const emb = parseEmbedded(html, {
    idRe: /"productId"\s*:\s*"?(\d{9,})/g,
    titleRes: [/"displayTitle"\s*:\s*"((?:[^"\\]|\\.)+)"/, /"title"\s*:\s*"((?:[^"\\]|\\.){8,})"/],
    priceRes: [
      /"formattedPrice"\s*:\s*"((?:[^"\\]|\\.)+)"/,
      /"minPrice"\s*:\s*(?<num>[\d.]+)\s*,[^}]*?"currencyCode"\s*:\s*"(?<cur>[A-Z]{3})"/,
      /"currencyCode"\s*:\s*"(?<cur>[A-Z]{3})"[^}]*?"minPrice"\s*:\s*(?<num>[\d.]+)/,
    ],
    imgRe: /"imgUrl"\s*:\s*"((?:[^"\\]|\\.)+)"/,
    makeUrl: (id) => `https://www.aliexpress.com/item/${id}.html`,
    defaultCurrency: 'USD',
  });
  if (emb.length) return emb;
  return U.extractByAnchors(html, { hrefRe: /\/item\/\d+\.html/, base: 'https://www.aliexpress.com/', cleanUrl: STORES.aliexpress.canonical });
}

function parseTemu(html) {
  const emb = parseEmbedded(html, {
    idRe: /"goods_?[iI]d"\s*:\s*"?(\d{6,})/g,
    titleRes: [/"(?:goods_name|goodsName|title)"\s*:\s*"((?:[^"\\]|\\.){8,})"/],
    priceRes: [/"(?:price_str|priceStr|salePriceText)"\s*:\s*"((?:[^"\\]|\\.)+)"/, /"(?:price_text|priceText)"\s*:\s*\[?"((?:[^"\\]|\\.)+)"/],
    imgRe: /"(?:thumb_url|thumbUrl|image_url|imageUrl)"\s*:\s*"((?:[^"\\]|\\.)+)"/,
    makeUrl: (id) => `https://www.temu.com/goods.html?goods_id=${id}`,
    defaultCurrency: 'USD',
  });
  if (emb.length) return emb;
  return U.extractByAnchors(html, { hrefRe: STORES.temu.productRe, base: 'https://www.temu.com/', cleanUrl: STORES.temu.canonical });
}

const DIRECT = {
  ebay: { url: (q) => `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q)}&_ipg=60`, parse: parseEbay },
  amazon: { url: (q) => `https://www.amazon.com/s?k=${encodeURIComponent(q)}&language=en_US`, parse: parseAmazon },
  thomann: { url: (q) => `https://www.thomann.de/intl/search_dir.html?sw=${encodeURIComponent(q)}&ls=50`, parse: parseThomann },
  aliexpress: {
    url: (q) =>
      `https://www.aliexpress.com/w/wholesale-${encodeURIComponent(q.trim().replace(/\s+/g, '-'))}.html?SearchText=${encodeURIComponent(q)}&g=y`,
    parse: parseAliExpress,
  },
  temu: { url: (q) => `https://www.temu.com/search_result.html?search_key=${encodeURIComponent(q)}`, parse: parseTemu },
};

async function searchDirect(storeKey, q) {
  const d = DIRECT[storeKey];
  let text;
  try {
    ({ text } = await U.fetchText(d.url(q), {
      timeout: 9000,
      headers: storeKey === 'aliexpress' ? { Cookie: 'aep_usuc_f=site=glo&c_tp=USD&region=IL&b_locale=en_US' } : {},
    }));
  } catch (e) {
    note('direct:' + storeKey, { error: e.message });
    throw e;
  }
  dump(storeKey, text);
  const items = d.parse(text);
  note('direct:' + storeKey, { bytes: text.length, title: pageTitle(text), items: items.length, blocked: U.looksBlocked(text) });
  if (!items.length && U.looksBlocked(text)) throw new U.BlockedError('captcha');
  // A very short page with no products is a bot-check / challenge page, not an empty search.
  if (!items.length && text.length < 6000) throw new U.BlockedError('challenge page');
  return items;
}

// ======================= SEARCH-ENGINE LAYER =======================

function decodeBingUrl(href) {
  try {
    const u = new URL(href, 'https://www.bing.com');
    if (/bing\.com$/.test(u.hostname) && u.pathname.startsWith('/ck/')) {
      const enc = u.searchParams.get('u') || '';
      const b64 = enc.replace(/^a1/, '').replace(/-/g, '+').replace(/_/g, '/');
      return Buffer.from(b64, 'base64').toString('utf8');
    }
    return u.href;
  } catch {
    return href;
  }
}

function parseDuckDuckGo(html) {
  const out = [];
  const blocks = html.split(/<div[^>]+class="[^"]*\bresult\b[^"]*"/i).slice(1);
  for (const b of blocks) {
    const a = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(b);
    if (!a) continue;
    let href = U.decodeEntities(a[1]);
    const ud = /[?&]uddg=([^&]+)/.exec(href);
    if (ud) href = decodeURIComponent(ud[1]);
    if (href.startsWith('//')) href = 'https:' + href;
    const sn = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/i.exec(b);
    out.push({ url: href, title: U.stripTags(a[2]), snippet: sn ? U.stripTags(sn[1]) : '', image: '' });
  }
  return out;
}

function parseBing(html) {
  const out = [];
  const blocks = html.split(/<li[^>]+class="[^"]*\bb_algo\b[^"]*"[^>]*>/i).slice(1);
  for (const b of blocks) {
    const a = /<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(b);
    if (!a) continue;
    const body = b.split(/<\/li>/i)[0];
    const snippet = U.stripTags(body.replace(/<h2[\s\S]*?<\/h2>/i, '')).slice(0, 500);
    out.push({ url: decodeBingUrl(U.decodeEntities(a[1])), title: U.stripTags(a[2]), snippet, image: '' });
  }
  return out;
}

const engineCache = new Map();
async function engineQuery(engine, query) {
  const key = engine + '|' + query;
  const c = engineCache.get(key);
  if (c && Date.now() - c.t < 20 * 60e3) return c.v;
  let v = [];
  if (engine === 'ddg') {
    const { text } = await U.fetchText('https://html.duckduckgo.com/html/', {
      method: 'POST',
      body: new URLSearchParams({ q: query, kl: 'us-en' }).toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://html.duckduckgo.com/' },
      timeout: 8000,
    });
    v = parseDuckDuckGo(text);
    note('ddg', { bytes: text.length, title: pageTitle(text), results: v.length, q: query });
    if (!v.length && /anomaly|challenge/i.test(text)) throw new U.BlockedError('ddg challenge');
  } else if (engine === 'bing') {
    const { text } = await U.fetchText(
      `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en-US&cc=US&count=30`,
      { timeout: 8000, headers: { Cookie: 'SRCHHPGUSR=ADLT=OFF&NRSLT=30; _EDGE_CD=m=en-us&u=en-us' } }
    );
    if (!dump.bingDone) { dump('bing', text); dump.bingDone = true; }
    v = parseBing(text);
    note('bing', { bytes: text.length, title: pageTitle(text), results: v.length, q: query });
  }
  engineCache.set(key, { t: Date.now(), v });
  return v;
}

function storeOfUrl(url) {
  for (const [k, s] of Object.entries(STORES)) {
    const domains = [s.domain, ...(s.altDomains || [])];
    if (domains.some((d) => new RegExp(`(^|\\.)${d.replace('.', '\\.')}`, 'i').test(safeHost(url)))) return k;
  }
  return null;
}
function safeHost(u) {
  try {
    return new URL(u).hostname;
  } catch {
    return '';
  }
}

async function searchEngines(storeKey, q) {
  const s = STORES[storeKey];
  const sites = [s.domain, ...(s.altDomains || []).slice(0, 1)];
  const queries = [`${q} site:${sites[0]}`];
  if (sites[1]) queries.push(`${q} site:${sites[1]}`);
  const jobs = [];
  for (const qq of queries) for (const e of ['bing', 'ddg']) jobs.push(engineQuery(e, qq + (e === 'bing' ? ' price' : '')));
  const settled = await Promise.allSettled(jobs);
  settled.forEach((r, i) => r.status === 'rejected' && note(`engine-error:${storeKey}:${i}`, { error: r.reason && r.reason.message }));
  const raw = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (!raw.length && settled.every((r) => r.status === 'rejected')) throw settled[0].reason;
  const out = [];
  for (const r of raw) {
    if (storeOfUrl(r.url) !== storeKey) continue;
    if (!s.productRe.test(r.url)) continue;
    const price = U.firstPrice(r.title) || U.firstPrice(r.snippet);
    const title = r.title.replace(/\s*[-|:]\s*(Amazon\.com|AliExpress|eBay|Temu|Thomann.*)$/i, '').replace(/^Amazon\.com\s*:\s*/i, '');
    out.push({
      title,
      url: s.canonical(r.url),
      price: price ? price.value : null,
      currency: price ? price.currency : null,
      image: '',
      snippet: r.snippet,
    });
  }
  return out;
}

// Optional: Google Shopping through SerpAPI (only when SERPAPI_KEY env var is set).
async function searchGoogleShopping(q) {
  const key = process.env.SERPAPI_KEY;
  if (!key) return [];
  const data = await U.fetchJSON(
    `https://serpapi.com/search.json?engine=google_shopping&gl=us&hl=en&num=60&q=${encodeURIComponent(q)}&api_key=${key}`,
    { timeout: 10000 }
  );
  return (data.shopping_results || [])
    .map((r) => {
      const src = (r.source || '').toLowerCase();
      const storeKey = Object.keys(STORES).find((k) => src.includes(k)) || storeOfUrl(r.link || '');
      const p = r.extracted_price != null ? { value: r.extracted_price, currency: 'USD' } : U.firstPrice(r.price || '');
      return {
        storeKey,
        title: r.title,
        url: r.link || r.product_link,
        price: p ? p.value : null,
        currency: p ? p.currency : null,
        image: r.thumbnail || '',
      };
    })
    .filter((r) => r.storeKey && r.url);
}

// ======================= MERGE & RELEVANCE =======================

function mergeLists(...lists) {
  const map = new Map();
  for (const list of lists)
    for (const p of list) {
      if (!p || !p.url) continue;
      const prev = map.get(p.url);
      if (!prev) map.set(p.url, { ...p });
      else {
        if (!prev.price && p.price) {
          prev.price = p.price;
          prev.currency = p.currency;
        }
        if (!prev.image && p.image) prev.image = p.image;
        if ((!prev.title || prev.title.length < 10) && p.title) prev.title = p.title;
      }
    }
  return [...map.values()];
}

const STOP = new Set(['the', 'a', 'an', 'for', 'with', 'and', 'of', 'to', 'in', 'on', 'new']);
function tokens(s) {
  return (s.toLowerCase().match(/[a-z0-9֐-׿]+(?:[-.][a-z0-9]+)*/g) || []).filter((t) => t.length > 1 && !STOP.has(t));
}
function relevance(item, qTokens) {
  if (!qTokens.length) return 1;
  const hay = (item.title + ' ' + (item.snippet || '')).toLowerCase();
  const compact = hay.replace(/[\s\-_.]/g, '');
  let hit = 0;
  for (const t of qTokens) if (hay.includes(t) || compact.includes(t.replace(/[\-.]/g, ''))) hit++;
  return hit / qTokens.length;
}

async function searchStore(storeKey, q, extra = []) {
  const started = Date.now();
  const [direct, engines] = await Promise.allSettled([searchDirect(storeKey, q), searchEngines(storeKey, q)]);
  const d = direct.status === 'fulfilled' ? direct.value : [];
  const e = engines.status === 'fulfilled' ? engines.value : [];
  let items = mergeLists(d, extra, e);
  const qTokens = tokens(q);
  const need = qTokens.length <= 2 ? 1 : 0.6;
  const rawCount = mergeLists(d, extra, e).length;
  items = items
    .map((p) => ({ ...p, relevance: relevance(p, qTokens) }))
    .filter((p) => p.title && p.relevance >= need)
    .filter((p) => p.price == null || (p.price > 0 && p.price < 500000));
  items.sort((a, b) => (b.price != null) - (a.price != null) || b.relevance - a.relevance);
  items = items.slice(0, 20).map(({ snippet, ...p }) => ({ ...p, store: STORES[storeKey].name, storeKey }));

  const methods = [];
  if (d.length) methods.push('direct');
  if (e.length) methods.push('search-engine');
  if (extra.length) methods.push('google-shopping');
  const errs = [direct, engines].filter((r) => r.status === 'rejected').map((r) => r.reason);
  const blocked = errs.some((x) => x && (x.name === 'BlockedError' || /HTTP 403|HTTP 429|timeout/.test(x.message || '')));
  // Why nothing usable came back, so the UI can say the right thing:
  //  - 'ok'        : matching products found
  //  - 'blocked'   : the store refused or challenged the request
  //  - 'unrelated' : the store answered, but with products that don't match the query
  //  - 'no-hits'   : the store answered and says it has no such product
  //  - 'error'     : something else failed
  let reason = 'ok';
  if (!items.length) {
    if (rawCount > 0) reason = 'unrelated';
    else if (blocked) reason = 'blocked';
    else if (errs.length) reason = 'error';
    else reason = 'no-hits';
  }
  return {
    storeKey,
    store: STORES[storeKey].name,
    ok: items.length > 0,
    reason,
    count: items.length,
    priced: items.filter((i) => i.price != null).length,
    methods,
    blocked: reason === 'blocked',
    error: items.length ? null : errs.length ? errs.map((x) => (x && x.message) || String(x)).join('; ') : reason === 'unrelated' ? 'store returned unrelated products' : 'no matching products',
    ms: Date.now() - started,
    searchUrl: STORES[storeKey].searchUrl(q),
    items,
  };
}

module.exports = {
  STORES,
  diag,
  searchStore,
  searchGoogleShopping,
  // exported for tests
  parseEbay,
  parseAmazon,
  parseThomann,
  parseAliExpress,
  parseTemu,
  parseDuckDuckGo,
  parseBing,
  decodeBingUrl,
  tokens,
  relevance,
  mergeLists,
};
