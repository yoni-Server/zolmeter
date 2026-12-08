'use strict';
// בדיקת משלוח לישראל ועלות המשלוח מתוך דף המוצר.
// מחזיר: shipsIL (true | false | null = לא ידוע), shippingILS (מספר | 0 = חינם | null = לא ידוע), shippingText.
const U = require('./util');
const { toILS } = require('./services');

const NOT_SHIP = /(does not|doesn'?t|do not|cannot|can'?t|won'?t) ship (to|outside)[^.]{0,30}(israel)|not (available|eligible) (for|to) (shipping )?(to )?israel|ships? only (within|to) (the )?(united states|usa|us)\b|אין משלוח לישראל|לא נשלח לישראל/i;
const SHIP_IL = /ships? (worldwide|internationally|to israel)|(shipping|delivery) to israel|משלוח לישראל|delivers? to israel|to israel[^.]{0,40}(shipping|delivery)|ישראל[^.]{0,20}משלוח/i;
const FREE_SHIP = /free (international )?(shipping|delivery)|shipping[^.]{0,20}\bfree\b|משלוח חינם|free shipping/i;
// shipping label followed (within ~90 chars) by a price
const SHIP_COST = /(?:shipping|delivery|postage|import charges?|משלוח)[^.\n]{0,90}?((?:US\s?\$|C\$|€|£|₪|\$|USD|EUR|GBP|ILS|NIS)\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|₪|\$|USD|EUR|GBP|ILS|NIS))/i;

function textOf(html) {
  return U.stripTags(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ')).slice(0, 400000);
}

async function checkShipping(url, rates) {
  const out = { shipsIL: null, shippingILS: null, shippingText: '' };
  let html;
  try {
    ({ text: html } = await U.fetchText(url, { timeout: 7000 }));
  } catch (e) {
    out.shippingText = 'לא נבדק: ' + (e.message || 'שגיאה');
    return out;
  }
  const t = textOf(html);
  if (NOT_SHIP.test(t)) {
    out.shipsIL = false;
    out.shippingText = 'לא נשלח לישראל';
    return out;
  }
  if (SHIP_IL.test(t)) out.shipsIL = true;

  const cost = SHIP_COST.exec(t);
  if (FREE_SHIP.test(t) && (!cost || /free|חינם/i.test(t.slice(Math.max(0, FREE_SHIP.exec(t).index - 5), FREE_SHIP.exec(t).index + 40)))) {
    out.shippingILS = 0;
    out.shippingText = 'משלוח חינם';
    if (out.shipsIL == null) out.shipsIL = true; // free shipping shown on a store page usually means it ships
  } else if (cost) {
    const p = U.firstPrice(cost[1]);
    if (p) {
      out.shippingILS = toILS(p.value, p.currency, rates);
      out.shippingText = `משלוח ${U.decodeEntities(cost[1]).trim()}`;
    }
  }
  if (!out.shippingText) out.shippingText = out.shipsIL ? 'נשלח לישראל · עלות לא ברורה' : 'משלוח לישראל לא ברור';
  return out;
}

// Runs checks with a small concurrency limit.
async function checkMany(items, rates, limit = 4) {
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const it = items[i++];
      Object.assign(it, await checkShipping(it.url, rates).catch(() => ({ shipsIL: null, shippingILS: null, shippingText: 'לא נבדק' })));
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return items;
}

module.exports = { checkShipping, checkMany, NOT_SHIP, SHIP_IL, FREE_SHIP, SHIP_COST };
