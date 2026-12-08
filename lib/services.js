'use strict';
// Translation (Hebrew -> English) and live exchange rates, both with free no-key APIs and safe fallbacks.
const { fetchJSON } = require('./util');

const HEB_RE = /[֐-׿]/;
const tCache = new Map();

async function toEnglish(q) {
  q = q.trim();
  if (!HEB_RE.test(q)) return { text: q, translated: false };
  if (tCache.has(q)) return tCache.get(q);
  const attempts = [
    async () => {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=iw&tl=en&dt=t&q=${encodeURIComponent(q)}`;
      const data = await fetchJSON(url, { timeout: 4000 });
      return (data[0] || []).map((x) => x[0]).join('').trim();
    },
    async () => {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(q)}&langpair=he|en`;
      const data = await fetchJSON(url, { timeout: 4000 });
      const t = data && data.responseData && data.responseData.translatedText;
      if (!t || /MYMEMORY WARNING/i.test(t)) throw new Error('mymemory limit');
      return t.trim();
    },
  ];
  for (const fn of attempts) {
    try {
      const text = await fn();
      if (text && !HEB_RE.test(text)) {
        const r = { text, translated: true };
        tCache.set(q, r);
        return r;
      }
    } catch {
      /* try next */
    }
  }
  // Last resort: keep only the Latin part (brand/model numbers usually are Latin)
  const latin = q.replace(/[֐-׿"״׳']+/g, ' ').replace(/\s+/g, ' ').trim();
  return { text: latin || q, translated: false, failed: true };
}

// ---------- Exchange rates ----------
// Fallback values (approximate). Live rates replace them when the API is reachable.
const FALLBACK = { USD: 1, ILS: 3.6, EUR: 0.92, GBP: 0.79, CAD: 1.38, AUD: 1.52 };
let rates = { base: 'USD', rates: FALLBACK, updated: null, live: false };
let lastTry = 0;

let inflight = null;
function getRates() {
  const fresh = rates.live && Date.now() - lastTry < 6 * 3600e3;
  if (fresh || (!inflight && Date.now() - lastTry < 10 * 60e3)) return Promise.resolve(rates);
  if (!inflight) inflight = loadRates().finally(() => (inflight = null));
  return inflight;
}
async function loadRates() {
  lastTry = Date.now();
  try {
    const d = await fetchJSON('https://open.er-api.com/v6/latest/USD', { timeout: 4000 });
    if (d && d.rates && d.rates.ILS) {
      rates = { base: 'USD', rates: d.rates, updated: d.time_last_update_utc || new Date().toUTCString(), live: true };
    }
  } catch {
    try {
      const d = await fetchJSON('https://api.frankfurter.app/latest?from=USD', { timeout: 4000 });
      if (d && d.rates && d.rates.ILS) {
        rates = { base: 'USD', rates: { USD: 1, ...d.rates }, updated: d.date, live: true };
      }
    } catch {
      /* keep fallback */
    }
  }
  return rates;
}

function toILS(value, currency, r = rates.rates) {
  if (value == null || !currency) return null;
  if (currency === 'ILS') return value;
  const from = r[currency];
  if (!from || !r.ILS) return null;
  return Math.round((value / from) * r.ILS * 100) / 100;
}

module.exports = { toEnglish, getRates, toILS, HEB_RE };
