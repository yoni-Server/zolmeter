'use strict';
// Shared helpers: HTTP fetching, HTML parsing and price parsing. No external dependencies.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

class BlockedError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'BlockedError';
  }
}

async function fetchText(url, opts = {}) {
  const { timeout = 9000, headers = {}, method = 'GET', body, lang = 'en-US,en;q=0.9,he;q=0.8' } = opts;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      body,
      redirect: 'follow',
      signal: ctrl.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
        'Accept-Language': lang,
        'Cache-Control': 'no-cache',
        ...headers,
      },
    });
    const text = await res.text();
    if ([401, 403, 429, 503].includes(res.status)) throw new BlockedError(`HTTP ${res.status}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { text, url: res.url, status: res.status };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('timeout');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJSON(url, opts = {}) {
  const { text } = await fetchText(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
  return JSON.parse(text);
}

const BLOCK_RE =
  /validateCaptcha|api-services-support@amazon|robot check|are you a human|cf-chl-|px-captcha|unusual traffic|slide to verify|x5secdata|_____tmd_____|punish\?|captcha-delivery|verify you are human|access denied/i;
function looksBlocked(html) {
  return BLOCK_RE.test(html || '');
}

// ---------- HTML helpers ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", '#47': '/' };
function decodeEntities(s = '') {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z0-9#]+);/gi, (m, n) => (ENT[n.toLowerCase()] !== undefined ? ENT[n.toLowerCase()] : m));
}
function stripTags(html = '') {
  return decodeEntities(
    String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}
function attr(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decodeEntities(m[2] !== undefined ? m[2] : m[3]) : '';
}
function absUrl(href, base) {
  try {
    if (href.startsWith('//')) href = 'https:' + href;
    return new URL(href, base).href;
  } catch {
    return '';
  }
}
function unescapeJsonString(s = '') {
  try {
    return JSON.parse('"' + s.replace(/"/g, '\\"').replace(/\\\\"/g, '\\"') + '"');
  } catch {
    return s.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\\//g, '/');
  }
}
function firstImg(html, base) {
  const re = /<img\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const src = attr(tag, 'data-src') || attr(tag, 'data-original') || attr(tag, 'src') || (attr(tag, 'srcset') || '').split(' ')[0];
    if (src && !src.startsWith('data:') && !/sprite|pixel|blank|spacer|1x1|logo/i.test(src)) return absUrl(src, base);
  }
  return '';
}

// ---------- Price parsing ----------
const CUR_TOKENS = [
  [/^(US\s?\$|USD|\$)$/i, 'USD'],
  [/^(C\$|CAD)$/i, 'CAD'],
  [/^(AU?\$|AUD)$/i, 'AUD'],
  [/^(€|EUR)$/i, 'EUR'],
  [/^(£|GBP)$/i, 'GBP'],
  [/^(₪|ILS|NIS|ש["״']ח)$/i, 'ILS'],
];
function curCode(tok) {
  tok = (tok || '').trim();
  for (const [re, code] of CUR_TOKENS) if (re.test(tok)) return code;
  return null;
}
const NUM = '(\\d{1,3}(?:[.,\\u00a0\\u202f ]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
const CUR = '(US\\s?\\$|C\\$|AU?\\$|USD|EUR|GBP|ILS|NIS|CAD|AUD|₪|€|£|\\$|ש["״\']ח)';
const PRICE_RE = new RegExp(`${CUR}\\s?${NUM}|${NUM}\\s?${CUR}`, 'gi');

function normNum(s) {
  s = String(s).replace(/[\s  ]/g, '');
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > -1 && ld > -1) {
    s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lc > -1) {
    s = /,\d{1,2}$/.test(s) ? s.replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (ld > -1 && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : null;
}

function findPrices(text) {
  const out = [];
  if (!text) return out;
  PRICE_RE.lastIndex = 0;
  let m;
  while ((m = PRICE_RE.exec(text))) {
    const cur = curCode(m[1] || m[4]);
    const val = normNum(m[2] || m[3]);
    if (cur && val && val > 0 && val < 1e6) out.push({ value: val, currency: cur });
  }
  return out;
}
function firstPrice(text) {
  return findPrices(text)[0] || null;
}

// ---------- JSON-LD ----------
function extractJsonLd(html, base) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    let data;
    try {
      data = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(walk);
      const type = [].concat(n['@type'] || []).join(',');
      if (/Product/i.test(type)) {
        let offer = n.offers;
        if (Array.isArray(offer)) offer = offer[0];
        if (offer && offer.offers) offer = [].concat(offer.offers)[0];
        const price = offer && (offer.price ?? offer.lowPrice);
        const img = [].concat(n.image || [])[0];
        out.push({
          title: decodeEntities(n.name || ''),
          price: price != null ? normNum(String(price)) : null,
          currency: offer && offer.priceCurrency ? String(offer.priceCurrency).toUpperCase() : null,
          url: absUrl(n.url || (offer && offer.url) || '', base),
          image: typeof img === 'string' ? absUrl(img, base) : img && img.url ? absUrl(img.url, base) : '',
        });
      }
      for (const k of ['@graph', 'itemListElement', 'item', 'mainEntity']) if (n[k]) walk(n[k]);
    };
    walk(data);
  }
  return out.filter((p) => p.title && p.url);
}

// ---------- Generic anchor-proximity extractor ----------
// Finds links matching hrefRe and takes the nearest price that follows the link in the markup.
function extractByAnchors(html, { hrefRe, base, window = 1600, cleanUrl = (u) => u }) {
  const byUrl = new Map();
  const re = /<a\b[^>]*href\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const href = decodeEntities(m[2] !== undefined ? m[2] : m[3]);
    if (!hrefRe.test(href)) continue;
    const url = cleanUrl(absUrl(href, base));
    if (!url) continue;
    const tag = m[0].slice(0, m[0].indexOf('>') + 1);
    let title = stripTags(m[4]) || attr(tag, 'title') || attr(tag, 'aria-label');
    if (!title) {
      const imgTag = /<img\b[^>]*>/i.exec(m[4]);
      if (imgTag) title = attr(imgTag[0], 'alt');
    }
    const after = html.slice(m.index, m.index + window);
    const price = firstPrice(stripTags(after));
    const image = firstImg(html.slice(Math.max(0, m.index - 600), m.index + window), base);
    const prev = byUrl.get(url) || { url, title: '', price: null, currency: null, image: '' };
    if (title && title.length > prev.title.length && title.length < 300) prev.title = title;
    if (!prev.price && price) {
      prev.price = price.value;
      prev.currency = price.currency;
    }
    if (!prev.image && image) prev.image = image;
    byUrl.set(url, prev);
  }
  return [...byUrl.values()].filter((p) => p.title && p.title.length > 3);
}

module.exports = {
  UA,
  BlockedError,
  fetchText,
  fetchJSON,
  looksBlocked,
  decodeEntities,
  stripTags,
  attr,
  absUrl,
  unescapeJsonString,
  firstImg,
  normNum,
  findPrices,
  firstPrice,
  curCode,
  extractJsonLd,
  extractByAnchors,
};
